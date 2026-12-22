package com.soulleak.mobile.soul;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;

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
    static final class Busy extends IOException {
        Busy() {
            super("SoundCloud is limiting requests right now. Try again in a while");
        }
    }

    /** This song can't be played from SoundCloud, however often it is asked. */
    static final class Locked extends Exception {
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

    String streamUrl;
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
        final CloudClient.Reply r = http.get("https://api-v2.soundcloud.com/resolve?url=" + enc(clean)
                + "&client_id=" + enc(key));
        if (r.status == 404) {
            throw new Locked("This song isn't on SoundCloud any more");
        }
        check(r.status);
        final JSONObject t = parse(r.text);
        if (!"track".equals(t.optString("kind", "track"))) {
            throw new Locked("That SoundCloud link isn't a song");
        }
        final String policy = t.optString("policy", "");
        if ("BLOCK".equals(policy)) {
            throw new Locked("SoundCloud doesn't offer this song in your country");
        }
        if ("SNIP".equals(policy)) {
            throw new Locked("SoundCloud only plays a preview of this song without Go+");
        }

        final List<Format> formats = new ArrayList<>();
        boolean locked = false;
        final JSONObject media = t.optJSONObject("media");
        final JSONArray all = media == null ? null : media.optJSONArray("transcodings");
        for (int i = 0; all != null && i < all.length(); i++) {
            final JSONObject c = all.optJSONObject(i);
            final JSONObject how = c == null ? null : c.optJSONObject("format");
            final String protocol = how == null ? "" : how.optString("protocol", "");
            if (protocol.contains("encrypted")) {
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
            throw new Locked(locked ? "SoundCloud locks this song with copy protection"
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
            if (address.isEmpty()) {
                continue;
            }
            final SoundCloudSong s = new SoundCloudSong();
            s.streamUrl = address;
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
            s.duration = Math.round(t.optLong("full_duration", t.optLong("duration", 0)) / 1000.0);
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
        if (status == 429 || status == 403) {
            throw new Busy();
        }
        if (status == 401) {
            throw new IOException("SoundCloud changed its key. Close Soulleak and open it again");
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
