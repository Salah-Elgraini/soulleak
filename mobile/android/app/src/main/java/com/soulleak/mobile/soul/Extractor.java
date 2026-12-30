package com.soulleak.mobile.soul;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.TextUtils;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.schabi.newpipe.extractor.Image;
import org.schabi.newpipe.extractor.InfoItem;
import org.schabi.newpipe.extractor.ListExtractor.InfoItemsPage;
import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.Page;
import org.schabi.newpipe.extractor.ServiceList;
import org.schabi.newpipe.extractor.StreamingService;
import org.schabi.newpipe.extractor.exceptions.ContentNotAvailableException;
import org.schabi.newpipe.extractor.linkhandler.SearchQueryHandler;
import org.schabi.newpipe.extractor.localization.ContentCountry;
import org.schabi.newpipe.extractor.localization.Localization;
import org.schabi.newpipe.extractor.playlist.PlaylistInfo;
import org.schabi.newpipe.extractor.playlist.PlaylistInfoItem;
import org.schabi.newpipe.extractor.search.SearchInfo;
import org.schabi.newpipe.extractor.services.soundcloud.SoundcloudParsingHelper;
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.AudioTrackType;
import org.schabi.newpipe.extractor.stream.DeliveryMethod;
import org.schabi.newpipe.extractor.stream.StreamInfo;
import org.schabi.newpipe.extractor.stream.StreamInfoItem;
import org.schabi.newpipe.extractor.stream.VideoStream;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;

/**
 * Everything that talks to YouTube / YouTube Music / SoundCloud, through NewPipeExtractor.
 * Replaces the desktop app's yt-dlp + local Node server. All methods block: call them off the main thread.
 */
public final class Extractor {

    /** Stream URLs from YouTube expire after ~6 h; re-resolve well before that. */
    private static final long CACHE_MS = 3L * 60 * 60 * 1000;

    private static boolean initialized;

    private static final Map<String, Resolved> CACHE = new ConcurrentHashMap<>();

    /** Songs whose stream address was refused, and the ways those addresses were obtained. */
    private static final Map<String, Set<Integer>> REFUSED = new ConcurrentHashMap<>();

    /** Lookups under way, so the same song is never looked up twice at once. */
    private static final Map<String, FutureTask<Resolved>> BUSY = new ConcurrentHashMap<>();

    /** The way NewPipeExtractor asks; other numbers are {@link YtDirect} devices. */
    private static final int EXTRACTOR = -1;

    /** The way that worked last: it goes first next time. */
    private static volatile int preferred = 0;

    /** Which YouTube video each Spotify song was matched to, kept between launches. */
    private static volatile SharedPreferences matches;

    /** Continuation state for "load more", keyed by an opaque token handed to the UI. */
    private static final Map<String, Continuation> PAGES = Collections.synchronizedMap(
            new LinkedHashMap<String, Continuation>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(final Map.Entry<String, Continuation> eldest) {
                    return size() > 40;
                }
            });

    private Extractor() { }

    private static final class Continuation {
        StreamingService service;
        SearchQueryHandler search; // set for search results
        String playlistUrl;        // set for playlists
        Page page;
    }

    /** A track that is ready to play. */
    public static final class Resolved {
        public String streamUrl;
        public boolean hls;
        public String title;
        public String artist;
        public String thumb;
        public long duration;
        /** The page this audio came from (for matched songs: the YouTube video that was found). */
        public String pageUrl;
        public final List<JSObject> related = new ArrayList<>();
        long at;
        int way = EXTRACTOR;
    }

    public static void rememberMatchesIn(final Context context) {
        if (matches == null) {
            matches = context.getApplicationContext().getSharedPreferences("soul_matches", Context.MODE_PRIVATE);
        }
    }

    /** Does the one-time questions the first song would otherwise wait for. */
    public static void warmUp() {
        try {
            init();
            YoutubeParsingHelper.getYoutubeMusicClientVersion();
        } catch (final Exception ignored) {
            // no connection yet: the first song does it
        }
    }

    public static synchronized void init() {
        if (initialized) {
            return;
        }
        Localization loc = Localization.DEFAULT;
        ContentCountry country = ContentCountry.DEFAULT;
        try {
            final Locale l = Locale.getDefault();
            if (!TextUtils.isEmpty(l.getLanguage())) {
                loc = Localization.fromLocale(l);
            }
            if (!TextUtils.isEmpty(l.getCountry())) {
                country = new ContentCountry(l.getCountry());
            }
        } catch (final Exception ignored) {
            // keep defaults
        }
        NewPipe.init(NpDownloader.get(), loc, country);
        initialized = true;
    }

    // ---------------------------------------------------------------- search

    /**
     * @param source ytmusic | ytalbums | youtube | soundcloud | scplaylists
     */
    public static JSObject search(final String query, final String source) throws Exception {
        init();
        final StreamingService service;
        final String filter;
        switch (source == null ? "ytmusic" : source) {
            case "youtube":
                service = ServiceList.YouTube;
                filter = "videos";
                break;
            case "ytalbums":
                service = ServiceList.YouTube;
                filter = "music_albums";
                break;
            case "ytvideolists":
                service = ServiceList.YouTube;
                filter = "playlists";
                break;
            case "ytplaylists":
                service = ServiceList.YouTube;
                filter = "music_playlists";
                break;
            case "soundcloud":
                service = ServiceList.SoundCloud;
                filter = "tracks";
                break;
            case "scplaylists":
                service = ServiceList.SoundCloud;
                filter = "playlists";
                break;
            case "ytmusic":
            default:
                service = ServiceList.YouTube;
                filter = "music_songs";
                break;
        }
        final SearchQueryHandler handler = service.getSearchQHFactory()
                .fromQuery(query, Collections.singletonList(filter), "");
        final SearchInfo info = SearchInfo.getInfo(service, handler);

        Continuation c = null;
        if (info.hasNextPage()) {
            c = new Continuation();
            c.service = service;
            c.search = handler;
            c.page = info.getNextPage();
        }
        return pageResult(info.getRelatedItems(), c);
    }

    public static JSObject more(final String token) throws Exception {
        init();
        final Continuation c = PAGES.remove(token);
        if (c == null) {
            return pageResult(Collections.<InfoItem>emptyList(), null);
        }
        final InfoItemsPage<? extends InfoItem> page;
        try {
            page = c.search != null ? SearchInfo.getMoreItems(c.service, c.search, c.page)
                    : PlaylistInfo.getMoreItems(c.service, c.playlistUrl, c.page);
        } catch (final Exception e) {
            PAGES.put(token, c); // so it can be tried again
            throw e;
        }
        Continuation next = null;
        if (page.hasNextPage()) {
            next = c;
            next.page = page.getNextPage();
        }
        return pageResult(page.getItems(), next);
    }

    public static JSObject playlist(final String url) throws Exception {
        init();
        final StreamingService service = NewPipe.getServiceByUrl(url);
        final PlaylistInfo info = PlaylistInfo.getInfo(service, url);
        Continuation c = null;
        if (info.hasNextPage()) {
            c = new Continuation();
            c.service = service;
            c.playlistUrl = url;
            c.page = info.getNextPage();
        }
        final JSObject result = pageResult(info.getRelatedItems(), c);
        result.put("title", info.getName());
        result.put("artist", cleanArtist(info.getUploaderName()));
        result.put("thumb", bestThumb(info.getThumbnails()));
        return result;
    }

    public static List<String> suggestions(final String query, final String source) {
        init();
        try {
            final StreamingService service = "soundcloud".equals(source)
                    ? ServiceList.SoundCloud : ServiceList.YouTube;
            final List<String> list = service.getSuggestionExtractor().suggestionList(query);
            return list == null ? Collections.<String>emptyList() : list;
        } catch (final Exception e) {
            return Collections.emptyList();
        }
    }

    private static JSObject pageResult(final List<? extends InfoItem> items, final Continuation next) {
        final JSArray arr = new JSArray();
        if (items != null) {
            for (final InfoItem it : items) {
                final JSObject o = item(it);
                if (o != null) {
                    arr.put(o);
                }
            }
        }
        final JSObject result = new JSObject();
        result.put("items", arr);
        if (next != null) {
            final String token = UUID.randomUUID().toString();
            PAGES.put(token, next);
            result.put("next", token);
        }
        return result;
    }

    static JSObject item(final InfoItem it) {
        if (it == null || TextUtils.isEmpty(it.getUrl())) {
            return null;
        }
        final JSObject o = new JSObject();
        o.put("url", it.getUrl());
        o.put("id", idFor(it.getUrl()));
        o.put("title", it.getName());
        o.put("thumb", bestThumb(it.getThumbnails()));
        o.put("source", it.getServiceId() == ServiceList.SoundCloud.getServiceId()
                ? "soundcloud" : "youtube");
        if (it instanceof StreamInfoItem) {
            final StreamInfoItem s = (StreamInfoItem) it;
            o.put("type", "track");
            o.put("artist", cleanArtist(s.getUploaderName()));
            o.put("duration", Math.max(0L, s.getDuration()));
        } else if (it instanceof PlaylistInfoItem) {
            final PlaylistInfoItem p = (PlaylistInfoItem) it;
            o.put("type", "playlist");
            o.put("artist", cleanArtist(p.getUploaderName()));
            o.put("count", p.getStreamCount());
        } else {
            return null; // channels etc. are not shown in this version
        }
        return o;
    }

    // ---------------------------------------------------------------- playback

    public static Resolved resolve(final String url, final boolean fresh) throws Exception {
        final String key = idFor(url);
        final Resolved onPhone = resolveOnPhone(url, key);
        if (onPhone != null) {
            return onPhone;
        }
        init();
        if (!fresh) {
            final Resolved hit = CACHE.get(key);
            if (hit != null && System.currentTimeMillis() - hit.at < CACHE_MS) {
                return hit;
            }
        }
        if (url.startsWith("soulmatch://")) {
            final Resolved matched = resolveMatch(url, fresh);
            CACHE.put(key, matched);
            return matched;
        }
        if (key.startsWith("soundcloud.com/") || key.startsWith("api.soundcloud.com/")) {
            return keep(key, askSoundCloud(url, refusedWays(key)));
        }
        if (!key.startsWith("yt:")) {
            return keep(key, extract(url, refusedWays(key)));
        }
        return keep(key, askYouTube(url, key));
    }

    private interface WithKey {
        SoundCloudSong ask(String key) throws Exception;
    }

    private static final SoundCloudSong.Get SOUNDCLOUD = at -> {
        final okhttp3.Request q = new okhttp3.Request.Builder().url(at)
                .header("User-Agent", NpDownloader.USER_AGENT).build();
        try (okhttp3.Response a = NpDownloader.get().client().newCall(q).execute()) {
            return new CloudClient.Reply(a.code(), a.body() == null ? "" : a.body().string());
        }
    };

    private static volatile String freshKey;
    private static long keyAskedAt;

    /** SoundCloud changes its key now and then: a refused one is replaced, and the question asked again. */
    private static SoundCloudSong withKey(final WithKey question) throws Exception {
        final String key = soundcloudKey();
        try {
            return question.ask(key);
        } catch (final SoundCloudSong.KeyRefused e) {
            final String other = newKey(key);
            if (other.equals(key)) {
                throw e;
            }
            return question.ask(other);
        }
    }

    private static synchronized String newKey(final String old) {
        if (freshKey != null && !freshKey.equals(old)) {
            return freshKey; // another song just got it
        }
        if (System.currentTimeMillis() - keyAskedAt < 2 * 60_000) {
            return old;
        }
        keyAskedAt = System.currentTimeMillis();
        try {
            final String found = SoundCloudKey.find(SOUNDCLOUD);
            if (found != null) {
                freshKey = found;
                return found;
            }
        } catch (final IOException e) {
            Log.w("SoulPlayback", "no new SoundCloud key: " + e.getMessage());
        }
        return old;
    }

    private static Resolved askSoundCloud(final String url, final Set<Integer> refused) throws Exception {
        return playable(withKey(key -> SoundCloudSong.find(url, key, refused, SOUNDCLOUD)));
    }

    private static Resolved playable(final SoundCloudSong s) {
        final Resolved r = new Resolved();
        r.pageUrl = s.page;
        r.streamUrl = s.streamUrl;
        r.hls = s.hls;
        r.way = s.way;
        r.title = s.title;
        r.artist = cleanArtist(s.artist);
        r.thumb = s.thumb;
        r.duration = s.duration;
        return r;
    }

    /** Asks YouTube in every way there is, the one that worked last first, until one has the song. */
    private static Resolved askYouTube(final String url, final String key) throws Exception {
        final String videoId = key.substring(3);
        final List<Integer> order = new ArrayList<>();
        order.add(preferred);
        for (final int way : new int[] {0, EXTRACTOR, 1, 2}) {
            if (way < YtDirect.count() && !order.contains(way)) {
                order.add(way);
            }
        }
        final List<Integer> last = new ArrayList<>(order);
        last.retainAll(refusedWays(key));
        order.removeAll(last); // their addresses didn't work: ask these ways last
        order.addAll(last);
        final Exception[] own = new Exception[1];
        final List<Callable<Resolved>> ways = new ArrayList<>();
        for (final int way : order) {
            ways.add(() -> {
                try {
                    final Resolved r = way == EXTRACTOR ? extract(url, Collections.<Integer>emptySet()) : YtDirect.fetch(videoId, way);
                    r.way = way;
                    return r;
                } catch (final Exception e) {
                    Log.w("SoulPlayback", key + " as " + nameOf(way) + ": " + e.getMessage());
                    if (way == EXTRACTOR) {
                        own[0] = e;
                    }
                    throw e;
                }
            });
        }
        final long start = System.currentTimeMillis();
        final List<Exception> errors = new ArrayList<>();
        final Resolved r = Race.first(ways, 1200, 15_000, errors);
        if (r != null) {
            preferred = r.way;
            Log.w("SoulPlayback", key + " found as " + nameOf(r.way) + " in "
                    + (System.currentTimeMillis() - start) + " ms");
            return r;
        }
        // The extractor's own reason decides whether another upload is worth trying.
        if (own[0] instanceof StreamInfo.StreamExtractException) {
            throw new ContentNotAvailableException("YouTube has no playable audio for this song");
        }
        if (own[0] != null && !(own[0] instanceof IOException)) {
            throw own[0];
        }
        for (final Exception e : errors) {
            if (!(e instanceof IOException)) {
                throw e;
            }
        }
        throw errors.get(0); // no connection
    }

    private static String nameOf(final int way) {
        return way == EXTRACTOR ? "extractor" : YtDirect.name(way);
    }

    private static Resolved keep(final String key, final Resolved r) {
        r.at = System.currentTimeMillis();
        CACHE.put(key, r);
        return r;
    }

    /** @param refused formats (see {@link #formatOf}) to avoid if there is another */
    private static Resolved extract(final String url, final Set<Integer> refused) throws Exception {
        final StreamInfo info = StreamInfo.getInfo(NewPipe.getServiceByUrl(url), url);
        final Resolved r = new Resolved();
        r.pageUrl = url;
        r.title = info.getName();
        r.artist = cleanArtist(info.getUploaderName());
        r.thumb = bestThumb(info.getThumbnails());
        r.duration = Math.max(0L, info.getDuration());

        final AudioStream audio = pickAudio(info.getAudioStreams(), refused);
        if (audio != null) {
            r.way = formatOf(audio);
            r.streamUrl = audio.getContent();
            r.hls = audio.getDeliveryMethod() == DeliveryMethod.HLS;
        } else {
            final VideoStream muxed = pickMuxed(info.getVideoStreams());
            if (muxed != null) {
                r.streamUrl = muxed.getContent();
                r.hls = muxed.getDeliveryMethod() == DeliveryMethod.HLS;
            } else if (!TextUtils.isEmpty(info.getHlsUrl())) {
                r.streamUrl = info.getHlsUrl();
                r.hls = true;
            }
        }
        if (TextUtils.isEmpty(r.streamUrl)) {
            throw new Exception("No playable audio found for this track");
        }

        try {
            final List<InfoItem> related = info.getRelatedItems();
            if (related != null) {
                for (final InfoItem it : related) {
                    if (it instanceof StreamInfoItem) {
                        final JSObject o = item(it);
                        if (o != null) {
                            r.related.add(o);
                        }
                    }
                }
            }
        } catch (final Exception ignored) {
            // related items are optional
        }

        return r;
    }

    /** Music that needs no network: local files, and songs saved with {@link Downloads}. */
    private static Resolved resolveOnPhone(final String url, final String key) {
        final Resolved r = new Resolved();
        r.at = System.currentTimeMillis();
        if (url.startsWith("content://")) {
            r.streamUrl = url;
            r.title = "";
            r.artist = "";
            r.thumb = "";
            return r;
        }
        final JSObject saved = Downloads.find(key);
        if (saved == null) {
            return null;
        }
        r.streamUrl = Downloads.audioUri(key).toString();
        r.hls = !TextUtils.isEmpty(saved.getString("pieces", "")); // saved in pieces, with an index
        r.title = saved.getString("title", "");
        r.artist = saved.getString("artist", "");
        r.thumb = saved.getString("cover", saved.getString("thumb", ""));
        r.duration = saved.optLong("duration", 0);
        final Resolved cached = CACHE.get(key);
        if (cached != null) {
            r.related.addAll(cached.related);
        }
        return r;
    }

    private static Set<Integer> refusedWays(final String key) {
        Set<Integer> ways = REFUSED.get(key);
        if (ways == null) {
            final Set<Integer> none = ConcurrentHashMap.newKeySet();
            ways = REFUSED.putIfAbsent(key, none);
            if (ways == null) {
                ways = none;
            }
        }
        return ways;
    }

    /** Another upload of a song, for when every address of the usual one is refused. Null if there is none. */
    public static Resolved otherUpload(final JSObject track, final String notThisPage) throws Exception {
        init();
        return elsewhere(track.getString("title", ""), track.getString("artist", ""), track.optLong("duration", 0),
                new HashSet<>(Arrays.asList(idFor(track.getString("url", "")), idFor(notThisPage))), true, false);
    }

    /**
     * Looks for the same song in other uploads, like the desktop app does: YouTube Music and YouTube first, then
     * SoundCloud.
     *
     * @param skip uploads (see {@link #idFor}) already known not to work
     */
    private static Resolved elsewhere(final String title, final String artist, final long length,
                                      final Set<String> skip, final boolean soundcloud, final boolean fresh) {
        if (TextUtils.isEmpty(title)) {
            return null;
        }
        final long duration = length <= 31 ? 0 : length; // 30 s is a preview's length, not the song's
        final Map<StreamInfoItem, Double> scores = new LinkedHashMap<>();
        final Set<String> seen = new HashSet<>(skip);
        for (final String filter : new String[] {"music_songs", "videos"}) {
            try {
                final SearchQueryHandler h = ServiceList.YouTube.getSearchQHFactory()
                        .fromQuery(SongMatch.query(artist, title), Collections.singletonList(filter), "");
                int n = 0;
                for (final InfoItem it : SearchInfo.getInfo(ServiceList.YouTube, h).getRelatedItems()) {
                    if (it instanceof StreamInfoItem && n++ < 12 && seen.add(idFor(it.getUrl()))) {
                        final StreamInfoItem s = (StreamInfoItem) it;
                        final double score = SongMatch.score(title, artist, duration, s.getName(),
                                s.getUploaderName() == null ? "" : cleanArtist(s.getUploaderName()), s.getDuration());
                        if (score >= SongMatch.MIN) {
                            scores.put(s, score);
                        }
                    }
                }
            } catch (final Exception e) {
                Log.w("SoulPlayback", "search for another upload: " + e.getMessage());
            }
        }
        final List<StreamInfoItem> found = new ArrayList<>(scores.keySet());
        Collections.sort(found, (x, y) -> Double.compare(scores.get(y), scores.get(x)));
        for (int i = 0; i < found.size() && i < 3; i++) {
            try {
                return resolve(found.get(i).getUrl(), fresh);
            } catch (final Exception e) {
                Log.w("SoulPlayback", found.get(i).getUrl() + " instead: " + e.getMessage());
            }
        }
        if (soundcloud) {
            try {
                final SoundCloudSong s = withKey(key -> SoundCloudSong.search(title, artist, duration, skip, key, SOUNDCLOUD));
                return s == null ? null : playable(s);
            } catch (final Exception e) {
                Log.w("SoulPlayback", "SoundCloud search for another upload: " + e.getMessage());
            }
        }
        return null;
    }

    /** The current address of this song doesn't work: drop it, and ask another way next time. */
    public static void forget(final String url) {
        final Resolved old = CACHE.remove(idFor(url));
        if (old != null && old.way == preferred) {
            preferred = old.way == EXTRACTOR ? 0 : EXTRACTOR; // don't start the next song this way
        }
        for (final String u : new String[] {url, old == null ? null : old.pageUrl}) {
            if (u != null) {
                CACHE.remove(idFor(u));
                refusedWays(idFor(u)).add(old == null ? preferred : old.way);
            }
        }
    }

    /**
     * Tracks from Spotify can't be streamed, so they carry a {@code soulmatch://track?q=artist title&d=seconds}
     * address instead. The song is found on YouTube Music (closest duration among the top results) and
     * that recording is played, the same way the desktop app matches Spotify imports.
     */
    private static Resolved resolveMatch(final String url, final boolean fresh) throws Exception {
        final Uri u = Uri.parse(url);
        final String q = u.getQueryParameter("q");
        if (TextUtils.isEmpty(q)) {
            throw new Exception("Nothing to search for");
        }
        long wanted = 0;
        try {
            wanted = Long.parseLong(u.getQueryParameter("d"));
        } catch (final Exception ignored) {
            // no duration: go by title and search order
        }
        final String key = idFor(url);
        final SharedPreferences known = matches;
        final String page = known == null ? null : known.getString(key, null);
        if (page != null) {
            try {
                return resolve(page, fresh); // found before: no need to search again
            } catch (final IOException network) {
                throw network;
            } catch (final Exception gone) {
                known.edit().remove(key).apply();
            }
        }
        final Resolved found = firstPlayable(q, wanted, "", false, fresh);
        if (known != null && !TextUtils.isEmpty(found.pageUrl)) {
            known.edit().putString(key, found.pageUrl).apply();
        }
        return found;
    }

    /** The key SoundCloud's own website uses, for reading public profiles. */
    public static String soundcloudKey() throws Exception {
        init();
        final String fresh = freshKey;
        return fresh != null ? fresh : SoundcloudParsingHelper.clientId();
    }

    /** Songs like this one, for autoplay: YouTube Music's radio for it, or what its page suggests. */
    public static List<JSObject> related(final String url) throws Exception {
        init();
        final java.util.regex.Matcher id = java.util.regex.Pattern.compile("(?:[?&]v=|youtu\\.be/)([\\w-]{11})").matcher(url);
        if (id.find()) {
            try {
                final Map<String, List<String>> headers = new java.util.HashMap<>();
                headers.put("Content-Type", Collections.singletonList("application/json"));
                headers.put("Origin", Collections.singletonList("https://music.youtube.com"));
                final List<JSObject> out = new ArrayList<>();
                for (final SongRadio.Song s : SongRadio.read(NpDownloader.get().post(
                        "https://music.youtube.com/youtubei/v1/next?prettyPrint=false", headers,
                        SongRadio.question(id.group(1), YoutubeParsingHelper.getYoutubeMusicClientVersion())
                                .getBytes(java.nio.charset.StandardCharsets.UTF_8)).responseBody(), id.group(1))) {
                    final JSObject o = new JSObject();
                    o.put("type", "track");
                    o.put("id", "yt:" + s.id);
                    o.put("url", "https://music.youtube.com/watch?v=" + s.id);
                    o.put("title", s.title);
                    o.put("artist", s.artist);
                    o.put("duration", s.duration);
                    o.put("thumb", s.thumb);
                    o.put("source", "youtube");
                    out.add(o);
                }
                if (!out.isEmpty()) {
                    return out;
                }
            } catch (final Exception e) {
                Log.w("SoulPlayback", "no song radio: " + e.getMessage());
            }
        }
        return extract(url, Collections.<Integer>emptySet()).related;
    }

    /**
     * Resolves a queue track. If YouTube says its video is gone or blocked here, another upload of the same
     * song is played instead.
     */
    public static Resolved resolveTrack(final JSObject track, final boolean fresh) throws Exception {
        final String key = idFor(track.getString("url", "")) + (fresh ? "|fresh" : "");
        final FutureTask<Resolved> mine = new FutureTask<>(() -> lookUp(track, fresh));
        final FutureTask<Resolved> theirs = BUSY.putIfAbsent(key, mine);
        if (theirs == null) {
            try {
                mine.run();
            } finally {
                BUSY.remove(key, mine);
            }
        }
        try {
            return (theirs == null ? mine : theirs).get();
        } catch (final ExecutionException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : e;
        }
    }

    /** Like {@link #resolveTrack}, but doesn't wait for SoundCloud: YouTube's upload will do if it is busy. */
    public static Resolved resolveAnyway(final JSObject track) throws Exception {
        try {
            return resolveTrack(track, false);
        } catch (final SoundCloudSong.Busy e) {
            final Resolved other = elsewhere(track.getString("title", ""), track.getString("artist", ""),
                    track.optLong("duration", 0), Collections.singleton(idFor(track.getString("url", ""))), false, false);
            if (other == null) {
                throw e;
            }
            return other;
        }
    }

    private static Resolved lookUp(final JSObject track, final boolean fresh) throws Exception {
        final String url = track.getString("url", "");
        try {
            return resolve(url, fresh);
        } catch (final IOException network) {
            throw network;
        } catch (final Exception e) {
            String title = track.getString("title", "");
            String artist = track.getString("artist", "");
            long duration = track.optLong("duration", 0);
            if (e instanceof SoundCloudSong.Locked) {
                final SoundCloudSong.Locked real = (SoundCloudSong.Locked) e;
                title = real.title.isEmpty() ? title : real.title;
                artist = real.artist.isEmpty() ? artist : real.artist;
                duration = real.duration > 31 ? real.duration : duration;
            }
            final Resolved other = url.startsWith("content:") ? null : elsewhere(title, artist, duration,
                    Collections.singleton(idFor(url)), true, fresh);
            if (other == null) {
                throw new Exception((url.contains("youtu") ? "YouTube refused it: " : "") + e.getMessage()
                        + ". No other upload matches it");
            }
            Log.w("SoulPlayback", idFor(url) + ": " + e.getMessage() + ", using " + other.pageUrl);
            CACHE.put(idFor(url), other);
            return other;
        }
    }

    /** Tries YouTube's results for a song, best match first, until one can be played. */
    private static Resolved firstPlayable(final String q, final long wanted, final String skipId,
                                          final boolean strict, final boolean fresh) throws Exception {
        String refusal = null;
        final Set<String> tried = new HashSet<>();
        tried.add(skipId);
        for (final String filter : new String[] {"music_songs", "videos"}) {
            final SearchQueryHandler h = ServiceList.YouTube.getSearchQHFactory()
                    .fromQuery(q, Collections.singletonList(filter), "");
            final SearchInfo info = SearchInfo.getInfo(ServiceList.YouTube, h);
            final List<StreamInfoItem> found = new ArrayList<>();
            final Map<StreamInfoItem, Double> scores = new HashMap<>();
            for (final InfoItem it : info.getRelatedItems()) {
                if (it instanceof StreamInfoItem && found.size() < 10) {
                    final StreamInfoItem s = (StreamInfoItem) it;
                    final double score = MatchScore.score(q, wanted,
                            s.getName() + " " + s.getUploaderName(), s.getDuration(), found.size());
                    found.add(s);
                    scores.put(s, score);
                }
            }
            Collections.sort(found, (x, y) -> Double.compare(scores.get(x), scores.get(y)));
            int attempts = 0;
            for (final StreamInfoItem s : found) {
                // Stay with real matches; only a name-only match may settle for a loose one, at the very end.
                final boolean loose = scores.get(s) > MatchScore.GOOD;
                if (loose && (strict || "music_songs".equals(filter))) {
                    break;
                }
                if (attempts >= 4) {
                    break;
                }
                if (!tried.add(idFor(s.getUrl()))) {
                    continue;
                }
                attempts++;
                try {
                    return resolve(s.getUrl(), fresh);
                } catch (final IOException network) {
                    throw network;
                } catch (final Exception e) {
                    refusal = e.getMessage(); // try the next upload
                }
            }
        }
        throw new Exception(refusal == null ? "Couldn't find this song on YouTube"
                : "YouTube refused it: " + refusal);
    }

    /** Tells a song's formats apart. Kept clear of the numbers used for ways to ask YouTube. */
    private static int formatOf(final AudioStream a) {
        return 1000 + ((a.getId() + a.getDeliveryMethod()).hashCode() & 0xfffff);
    }

    private static AudioStream pickAudio(final List<AudioStream> streams, final Set<Integer> refused) {
        if (streams == null) {
            return null;
        }
        AudioStream best = null;
        long bestScore = Long.MIN_VALUE;
        for (final AudioStream a : streams) {
            if (a == null || !a.isUrl() || TextUtils.isEmpty(a.getContent())) {
                continue;
            }
            final DeliveryMethod dm = a.getDeliveryMethod();
            if (dm != DeliveryMethod.PROGRESSIVE_HTTP && dm != DeliveryMethod.HLS) {
                continue;
            }
            long score = a.getAverageBitrate() > 0 ? a.getAverageBitrate() : 64;
            if (dm == DeliveryMethod.PROGRESSIVE_HTTP) {
                score += 100_000; // seekable and starts faster than HLS
            }
            if (refused.contains(formatOf(a))) {
                score -= 500_000;
            }
            final AudioTrackType type = a.getAudioTrackType();
            if (type != null && type != AudioTrackType.ORIGINAL) {
                score -= 1_000_000; // never pick a dubbed or descriptive track over the original
            }
            if (score > bestScore) {
                bestScore = score;
                best = a;
            }
        }
        return best;
    }

    private static VideoStream pickMuxed(final List<VideoStream> streams) {
        if (streams == null) {
            return null;
        }
        VideoStream best = null;
        for (final VideoStream v : streams) {
            if (v == null || v.isVideoOnly() || !v.isUrl()
                    || v.getDeliveryMethod() != DeliveryMethod.PROGRESSIVE_HTTP) {
                continue;
            }
            if (best == null || (v.getHeight() > 0 && v.getHeight() < best.getHeight())) {
                best = v; // smallest picture = least data for the same audio
            }
        }
        return best;
    }

    // ---------------------------------------------------------------- helpers

    static String bestThumb(final List<Image> images) {
        if (images == null || images.isEmpty()) {
            return "";
        }
        Image best = null;
        for (final Image img : images) {
            if (best == null || img.getHeight() > best.getHeight()) {
                best = img;
            }
        }
        return best == null ? "" : best.getUrl();
    }

    static String cleanArtist(final String name) {
        if (name == null) {
            return "";
        }
        String n = name.trim();
        if (n.endsWith(" - Topic")) {
            n = n.substring(0, n.length() - 8);
        }
        return n;
    }

    /** A stable id: the YouTube video id or the SoundCloud URL path. */
    public static String idFor(final String url) {
        if (url == null) {
            return "";
        }
        final int v = url.indexOf("v=");
        if (url.contains("youtu") && v >= 0) {
            String id = url.substring(v + 2);
            final int amp = id.indexOf('&');
            if (amp >= 0) {
                id = id.substring(0, amp);
            }
            return "yt:" + id;
        }
        if (url.contains("youtu.be/")) {
            String id = url.substring(url.indexOf("youtu.be/") + 9);
            final int q = id.indexOf('?');
            if (q >= 0) {
                id = id.substring(0, q);
            }
            return "yt:" + id;
        }
        return url.replaceFirst("^https?://(www\\.|m\\.)?", "");
    }
}
