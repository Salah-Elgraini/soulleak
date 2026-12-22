package com.soulleak.mobile.soul;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * A second way to get YouTube audio, for when NewPipeExtractor is refused. The extractor asks YouTube as one
 * kind of device only; YouTube regularly answers "unavailable" to one kind while others still get the song.
 * This asks as the same devices the desktop app uses. It is also quicker: one question and one check.
 */
final class YtDirect {

    private static volatile OkHttpClient client;

    private static final String IOS_UA =
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
    private static final String MUSIC_UA = "com.google.android.apps.youtube.music/7.27.52 "
            + "(Linux; U; Android 14; en_US; sdk_gphone64_x86_64 Build/UE1A.230829.036) gzip";
    private static final String VR_UA = "com.google.android.apps.youtube.vr.oculus/1.62.27 "
            + "(Linux; U; Android 14; en_US; Quest 3 Build/UP1A.231005.007.A1) gzip";

    private static final String[][] CLIENTS = {
        // name, version, host, user agent, extra client fields
        {"ANDROID_VR", "1.62.27", "www.youtube.com", VR_UA,
            "{\"deviceMake\":\"Oculus\",\"deviceModel\":\"Quest 3\",\"osName\":\"Android\","
                + "\"osVersion\":\"14\",\"androidSdkVersion\":34}"},
        {"IOS", "20.10.4", "www.youtube.com", IOS_UA,
            "{\"deviceMake\":\"Apple\",\"deviceModel\":\"iPhone16,2\",\"osName\":\"iOS\","
                + "\"osVersion\":\"18.3.2.22D60\"}"},
        {"ANDROID_MUSIC", "7.27.52", "music.youtube.com", MUSIC_UA, "{\"androidSdkVersion\":34}"},
    };

    private YtDirect() { }

    /** The user agent a stream address must be fetched with, or null if it isn't one of ours. */
    static String userAgentFor(final Uri uri) {
        final String c = uri.getQueryParameter("c");
        if (c == null) {
            return null;
        }
        for (final String[] client : CLIENTS) {
            if (client[0].equals(c)) {
                return client[3];
            }
        }
        return null;
    }

    /** How many kinds of device can be asked as. */
    static int count() {
        return CLIENTS.length;
    }

    static String name(final int device) {
        return CLIENTS[device][0];
    }

    /** Asks as one kind of device. An IOException means no connection; anything else is a refusal. */
    static Extractor.Resolved fetch(final String videoId, final int device) throws Exception {
        return ask(videoId, CLIENTS[device]);
    }

    private static OkHttpClient client() {
        if (client == null) {
            client = NpDownloader.get().client().newBuilder().callTimeout(8, TimeUnit.SECONDS).build();
        }
        return client;
    }

    private static Extractor.Resolved ask(final String videoId, final String[] client) throws Exception {
        final JSONObject device = new JSONObject(client[4]);
        device.put("clientName", client[0]);
        device.put("clientVersion", client[1]);
        device.put("hl", "en");
        device.put("gl", "US");
        final JSONObject body = new JSONObject();
        body.put("videoId", videoId);
        body.put("context", new JSONObject().put("client", device));
        body.put("contentCheckOk", true);
        body.put("racyCheckOk", true);

        final JSONObject data;
        try (Response res = client().newCall(new Request.Builder()
                .url("https://" + client[2] + "/youtubei/v1/player?prettyPrint=false")
                .header("User-Agent", client[3])
                .header("Content-Type", "application/json")
                .header("X-Goog-Api-Format-Version", "2")
                .post(RequestBody.create(body.toString().getBytes(StandardCharsets.UTF_8)))
                .build()).execute()) {
            if (!res.isSuccessful() || res.body() == null) {
                throw new Exception("answered " + res.code());
            }
            data = new JSONObject(res.body().string());
        }

        final JSONObject status = data.optJSONObject("playabilityStatus");
        if (status != null && !"OK".equals(status.optString("status", "OK"))) {
            throw new Exception(status.optString("status", "") + ": " + status.optString("reason", ""));
        }
        final JSONObject details = data.optJSONObject("videoDetails");
        if (details == null || !videoId.equals(details.optString("videoId", ""))) {
            throw new Exception("answered with a different video");
        }

        final JSONObject best = bestAudio(data.optJSONObject("streamingData"));
        if (best == null) {
            throw new Exception("no audio offered");
        }
        final Extractor.Resolved r = new Extractor.Resolved();
        r.streamUrl = best.optString("url", "");
        if (!loads(r.streamUrl, client[3], best.optLong("contentLength", 0))) {
            throw new Exception("audio refused");
        }
        r.pageUrl = "https://music.youtube.com/watch?v=" + videoId;
        r.title = details.optString("title", "");
        r.artist = Extractor.cleanArtist(details.optString("author", ""));
        r.duration = details.optLong("lengthSeconds", 0);
        r.thumb = "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg";
        return r;
    }

    private static JSONObject bestAudio(final JSONObject streaming) {
        final JSONArray formats = streaming == null ? null : streaming.optJSONArray("adaptiveFormats");
        JSONObject best = null;
        double bestScore = -1;
        for (int i = 0; formats != null && i < formats.length(); i++) {
            final JSONObject f = formats.optJSONObject(i);
            if (f == null || f.optString("url", "").isEmpty()
                    || !f.optString("mimeType", "").startsWith("audio/")) {
                continue;
            }
            double score = f.optDouble("bitrate", 0);
            final JSONObject track = f.optJSONObject("audioTrack");
            if (track != null && !track.optBoolean("audioIsDefault", true)) {
                score /= 1000; // a dubbed version
            }
            if (score > bestScore) {
                bestScore = score;
                best = f;
            }
        }
        return best;
    }

    /** Some addresses only serve the first part of a song, so a piece near the end is checked. */
    private static boolean loads(final String url, final String userAgent, final long length)
            throws IOException {
        final long from = Math.max(0, length - 2048);
        try (Response res = client().newCall(new Request.Builder().url(url)
                .header("User-Agent", userAgent)
                .header("Range", "bytes=" + from + "-" + (from + 1023)).build()).execute()) {
            return res.isSuccessful();
        }
    }
}
