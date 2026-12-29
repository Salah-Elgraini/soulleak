package com.soulleak.mobile.soul;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** Reads YouTube Music's "song radio": up to 50 songs that go with one, best first. The desktop app uses the same. */
final class SongRadio {

    static final class Song {
        String id;
        String title;
        String artist;
        String thumb;
        long duration;
    }

    private SongRadio() { }

    static String question(final String videoId, final String version) {
        return "{\"context\":{\"client\":{\"clientName\":\"WEB_REMIX\",\"clientVersion\":" + JSONObject.quote(version)
                + ",\"hl\":\"en\",\"gl\":\"US\"}},\"videoId\":" + JSONObject.quote(videoId)
                + ",\"playlistId\":" + JSONObject.quote("RDAMVM" + videoId) + ",\"isAudioOnly\":true}";
    }

    /** @param seed the song itself, which comes first in its own radio */
    static List<Song> read(final String json, final String seed) throws JSONException {
        final List<Song> out = new ArrayList<>();
        JSONObject o = at(new JSONObject(json), "contents", "singleColumnMusicWatchNextResultsRenderer", "tabbedRenderer",
                "watchNextTabbedResultsRenderer");
        final JSONArray tabs = o == null ? null : o.optJSONArray("tabs");
        o = tabs == null || tabs.length() == 0 ? null : at(tabs.optJSONObject(0), "tabRenderer", "content",
                "musicQueueRenderer", "content", "playlistPanelRenderer");
        final JSONArray rows = o == null ? null : o.optJSONArray("contents");
        for (int i = 0; rows != null && i < rows.length(); i++) {
            final JSONObject row = rows.optJSONObject(i);
            JSONObject v = at(row, "playlistPanelVideoRenderer");
            if (v == null) {
                v = at(row, "playlistPanelVideoWrapperRenderer", "primaryRenderer", "playlistPanelVideoRenderer");
            }
            final Song s = new Song();
            s.id = v == null ? "" : v.optString("videoId", "");
            if (!s.id.matches("[A-Za-z0-9_-]{11}") || s.id.equals(seed)) {
                continue;
            }
            s.title = text(v, "title");
            s.artist = text(v, "longBylineText").split(" • ")[0];
            for (final String part : text(v, "lengthText").split(":")) {
                s.duration = part.matches("\\d{1,4}") ? s.duration * 60 + Long.parseLong(part) : 0;
            }
            final JSONObject pics = at(v, "thumbnail");
            final JSONArray sizes = pics == null ? null : pics.optJSONArray("thumbnails");
            final JSONObject big = sizes == null || sizes.length() == 0 ? null : sizes.optJSONObject(sizes.length() - 1);
            s.thumb = big == null ? "https://i.ytimg.com/vi/" + s.id + "/hqdefault.jpg" : big.optString("url", "");
            if (!s.title.isEmpty() && s.duration <= 480) {
                out.add(s);
            }
        }
        return out;
    }

    private static JSONObject at(final JSONObject from, final String... path) {
        JSONObject o = from;
        for (final String p : path) {
            o = o == null ? null : o.optJSONObject(p);
        }
        return o;
    }

    private static String text(final JSONObject from, final String name) {
        final JSONObject o = at(from, name);
        final JSONArray runs = o == null ? null : o.optJSONArray("runs");
        final StringBuilder b = new StringBuilder();
        for (int i = 0; runs != null && i < runs.length(); i++) {
            final JSONObject r = runs.optJSONObject(i);
            b.append(r == null ? "" : r.optString("text", ""));
        }
        return b.toString().trim();
    }
}
