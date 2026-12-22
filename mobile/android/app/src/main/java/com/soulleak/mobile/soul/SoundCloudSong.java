package com.soulleak.mobile.soul;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds a SoundCloud song's audio with two requests: one for the song, one for the best format's address. The
 * general extractor asks for every format and for related songs too, which adds up to thousands of requests for a
 * long playlist, until SoundCloud stops answering.
 */
final class SoundCloudSong {

    interface Get {
        CloudClient.Reply get(String url) throws IOException;
    }

    /** SoundCloud wants fewer requests for a while. The song itself is fine: wait and ask again. */
    static class Busy extends IOException {
        Busy() {
            super("SoundCloud is limiting requests right now. Try again in a while");
        }
    }

    /** 401 or 403: the key is out of date, or it is really {@link Busy}. A new key tells which. */
    static final class KeyRefused extends Busy { }

    /** This song can't be played from SoundCloud, however often it is asked. */
    static final class Locked extends Exception {
        /** What SoundCloud says the song is, for finding it elsewhere: "" and 0 if it doesn't. */
        String title = "";
        String artist = "";
        long duration;

        Locked(final String why) {
            super(why);
        }
    }

    private static final class Format {
        String url;
        boolean hls;
        int id;
        int rank;
    }

    private static final Pattern NUMBER = Pattern.compile("tracks(?:/|:|%3A)+(\\d{5,})", Pattern.CASE_INSENSITIVE);

    String streamUrl;
    String page;
    boolean hls;
    int way;
    String title;
    String artist;
    String thumb;
    long duration;

    private SoundCloudSong() { }

    /** @param refused formats (see {@link #way}) whose address didn't work before: asked last */
    static SoundCloudSong find(final String page, final String key, final Set<Integer> refused, final Get http)
            throws Exception {
        final String clean = page.replaceFirst("[?#].*$", "").replaceFirst("^https?://(www\\.|m\\.)?", "https://");
        final Matcher number = NUMBER.matcher(clean);
        final CloudClient.Reply r = http.get((number.find()
                ? "https://api-v2.soundcloud.com/tracks/" + number.group(1) + "?"
                : "https://api-v2.soundcloud.com/resolve?url=" + enc(clean) + "&") + "client_id=" + enc(key));
        if (r.status == 404) {
            throw new Locked("This song isn't on SoundCloud any more");
        }
        check(r.status);
        final JSONObject t = parse(r.text);
        if (!"track".equals(t.optString("kind", "track"))) {
            throw new Locked("That SoundCloud link isn't a song");
        }
        try {
            return open(t, page, key, refused, http);
        } catch (final Locked e) {
            // Labels upload other people's songs, and a preview says it is 30 s long: use the full details.
            e.title = text(t, "title");
            e.artist = publisher(t).isEmpty() ? uploader(t) : publisher(t);
            e.duration = seconds(t);
            throw e;
        }
    }

    /** Another upload of a song on SoundCloud, or null. Covers, edits and other lengths don't count. */
    static SoundCloudSong search(final String title, final String artist, final long duration, final Set<String> skip,
                                 final String key, final Get http) throws Exception {
        final String q = (artist.isEmpty() ? "" : artist + " - ") + title;
        final CloudClient.Reply r = http.get("https://api-v2.soundcloud.com/search/tracks?q=" + enc(q)
                + "&limit=12&client_id=" + enc(key));
        check(r.status);
        final JSONArray all = parse(r.text).optJSONArray("collection");
        final List<JSONObject> found = new ArrayList<>();
        final Map<JSONObject, Double> scores = new HashMap<>();
        for (int i = 0; all != null && i < all.length(); i++) {
            final JSONObject t = all.optJSONObject(i);
            if (t == null || "SNIP".equals(t.optString("policy", "")) || t.optLong("duration", 0) <= 30000
                    || skip.contains(text(t, "permalink_url").replaceFirst("^https?://(www\\.|m\\.)?", ""))) {
                continue;
            }
            final double length = t.optLong("duration", 0) / 1000.0;
            final double score = SongMatch.score(title, artist, duration, text(t, "title"),
                    publisher(t).isEmpty() ? uploader(t) : publisher(t), length);
            if (score >= SongMatch.MIN_SOUNDCLOUD && SongMatch.notPlain(title, artist, duration, text(t, "title"),
                    uploader(t), publisher(t), length).isEmpty()) {
                found.add(t);
                scores.put(t, score);
            }
        }
        Collections.sort(found, (x, y) -> Double.compare(scores.get(y), scores.get(x)));
        for (int i = 0; i < found.size() && i < 3; i++) {
            try {
                return open(found.get(i), text(found.get(i), "permalink_url"), key, Collections.<Integer>emptySet(), http);
            } catch (final Locked next) {
                // this one is locked too
            }
        }
        return null;
    }

    private static String text(final JSONObject o, final String name) {
        return o == null || o.isNull(name) ? "" : o.optString(name, "").trim();
    }

    private static String uploader(final JSONObject t) {
        return text(t.optJSONObject("user"), "username");
    }

    private static String publisher(final JSONObject t) {
        return text(t.optJSONObject("publisher_metadata"), "artist");
    }

    private static long seconds(final JSONObject t) {
        return Math.round(Math.max(t.optLong("full_duration", 0), t.optLong("duration", 0)) / 1000.0);
    }

    private static SoundCloudSong open(final JSONObject t, final String page, final String key,
                                       final Set<Integer> refused, final Get http) throws Exception {
        final List<Format> formats = new ArrayList<>();
        boolean locked = false;
        final JSONObject media = t.optJSONObject("media");
        final JSONArray all = media == null ? null : media.optJSONArray("transcodings");
        for (int i = 0; all != null && i < all.length(); i++) {
            final JSONObject c = all.optJSONObject(i);
            final JSONObject how = c == null ? null : c.optJSONObject("format");
            final String protocol = how == null ? "" : how.optString("protocol", "");
            if ((protocol + (c == null ? "" : c.optString("url", ""))).matches("(?i).*(encrypted|/(cbcs|ctr|cenc)/).*")) {
                locked = true;
                continue;
            }
            if (c == null || c.optString("url", "").isEmpty() || c.optBoolean("snipped", false)
                    || !(protocol.equals("progressive") || protocol.equals("hls"))) {
                continue;
            }
            final Format f = new Format();
            final String preset = c.optString("preset", "");
            f.url = c.optString("url", "");
            f.hls = protocol.equals("hls");
            f.id = 1000 + ((preset + protocol).hashCode() & 0xfffff); // clear of the numbers for ways to ask YouTube
            f.rank = (f.hls ? 0 : 1000) + quality(preset) - (refused.contains(f.id) ? 100_000 : 0);
            formats.add(f);
        }
        if (formats.isEmpty()) {
            final String policy = t.optString("policy", "");
            throw new Locked("BLOCK".equals(policy) ? "SoundCloud doesn't offer this song in your country"
                    : "SNIP".equals(policy) ? "SoundCloud only plays a preview of this song without Go+"
                    : locked ? "SoundCloud locks this song with copy protection"
                    : "SoundCloud has no playable audio for this song");
        }
        Collections.sort(formats, (a, b) -> Integer.compare(b.rank, a.rank));

        for (final Format f : formats) {
            final String auth = t.optString("track_authorization", "");
            final CloudClient.Reply a = http.get(f.url + (f.url.contains("?") ? "&" : "?") + "client_id=" + enc(key)
                    + (auth.isEmpty() ? "" : "&track_authorization=" + enc(auth)));
            if (a.status == 403 || a.status == 404) {
                continue; // not this format
            }
            check(a.status);
            final String address = parse(a.text).optString("url", "");
            if (address.isEmpty() || address.contains("/preview/") || address.contains("cf-preview-media")
                    || address.matches("(?i).*/(cbcs|ctr|cenc)/.*")) {
                continue; // only 30 seconds of it, or locked
            }
            final SoundCloudSong s = new SoundCloudSong();
            s.streamUrl = address;
            s.page = page;
            s.hls = f.hls;
            s.way = f.id;
            s.title = t.optString("title", "");
            final JSONObject user = t.optJSONObject("user");
            s.artist = user == null ? "" : user.optString("username", "");
            String art = t.isNull("artwork_url") ? "" : t.optString("artwork_url", "");
            if (art.isEmpty() && user != null && !user.isNull("avatar_url")) {
                art = user.optString("avatar_url", "");
            }
            s.thumb = art.replace("-large.", "-t500x500.");
            s.duration = seconds(t);
            return s;
        }
        throw new Locked("SoundCloud refused to give this song's audio");
    }

    private static int quality(final String preset) {
        final String p = preset.toLowerCase(Locale.ROOT);
        return p.contains("aac_160") ? 160 : p.contains("mp3") ? 128 : p.contains("aac_96") ? 96
                : p.contains("opus") ? 64 : 10;
    }

    private static void check(final int status) throws IOException {
        if (status == 429) {
            throw new Busy();
        }
        if (status == 401 || status == 403) {
            throw new KeyRefused();
        }
        if (status < 200 || status > 299) {
            throw new IOException("SoundCloud returned " + status);
        }
    }

    private static JSONObject parse(final String text) throws IOException {
        try {
            return new JSONObject(text);
        } catch (final JSONException e) {
            throw new IOException("SoundCloud's answer couldn't be read");
        }
    }

    private static String enc(final String s) throws IOException {
        return URLEncoder.encode(s, "UTF-8");
    }
}
