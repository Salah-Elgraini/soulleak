package com.soulleak.mobile.soul;

import java.io.IOException;
import java.io.OutputStream;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Saves a song that is sent as a list of short pieces (HLS), as SoundCloud does for most songs. The pieces go
 * into one file, with an index of the same kind that says where each one is, so the saved song can be
 * skipped through like any other.
 */
final class HlsSaver {

    interface Source {
        String text(String url) throws IOException;

        /** Writes a piece and returns its size. {@code length} is -1 for all of it. */
        long copy(String url, long offset, long length, OutputStream to) throws IOException;
    }

    private static final class Part {
        String url;
        long offset;
        long length = -1;
        String seconds; // null for a header that the following pieces need
        boolean gap;
    }

    private static final Pattern URI = Pattern.compile("URI=\"([^\"]+)\"");
    private static final Pattern RANGE = Pattern.compile("BYTERANGE=\"([^\"]+)\"");
    private static final Pattern BANDWIDTH = Pattern.compile("[:,]BANDWIDTH=(\\d+)");

    private final List<Part> parts = new ArrayList<>();
    private int targetSeconds = 10;

    private HlsSaver() { }

    static HlsSaver open(final String url, final Source source) throws Exception {
        String at = url;
        String text = source.text(at);
        if (text.contains("#EXT-X-STREAM-INF")) {
            at = bestVariant(text, at);
            text = source.text(at);
        }
        if (!text.contains("#EXTM3U")) {
            throw new IOException("The song's list of pieces couldn't be read");
        }
        final HlsSaver h = new HlsSaver();
        h.parse(text, at);
        return h;
    }

    private static String bestVariant(final String text, final String base) throws Exception {
        String best = null;
        long bestRate = -1;
        long rate = -1;
        for (final String raw : text.split("\\r?\\n")) {
            final String line = raw.trim();
            if (line.startsWith("#EXT-X-STREAM-INF")) {
                final Matcher m = BANDWIDTH.matcher(line);
                rate = m.find() ? Long.parseLong(m.group(1)) : 0;
            } else if (!line.isEmpty() && !line.startsWith("#") && rate >= 0) {
                if (rate > bestRate) {
                    bestRate = rate;
                    best = line;
                }
                rate = -1;
            }
        }
        if (best == null) {
            throw new IOException("The song's list of pieces couldn't be read");
        }
        return new URL(new URL(base), best).toString();
    }

    private void parse(final String text, final String base) throws Exception {
        final URL from = new URL(base);
        String seconds = null;
        String range = null;
        boolean gap = false;
        boolean finished = false;
        Part before = null;
        for (final String raw : text.split("\\r?\\n")) {
            final String line = raw.trim();
            if (line.startsWith("#EXTINF:")) {
                seconds = line.substring(8).split(",")[0].trim();
            } else if (line.startsWith("#EXT-X-BYTERANGE:")) {
                range = line.substring(17).trim();
            } else if (line.startsWith("#EXT-X-TARGETDURATION:")) {
                targetSeconds = Integer.parseInt(line.substring(22).trim());
            } else if (line.startsWith("#EXT-X-DISCONTINUITY") && !line.contains("SEQUENCE")) {
                gap = true;
            } else if (line.startsWith("#EXT-X-KEY:") && !line.contains("METHOD=NONE")) {
                throw new Exception("SoundCloud protects this song, so it can't be saved");
            } else if (line.startsWith("#EXT-X-ENDLIST")) {
                finished = true;
            } else if (line.startsWith("#EXT-X-MAP:")) {
                final Matcher u = URI.matcher(line);
                if (u.find()) {
                    final Matcher r = RANGE.matcher(line);
                    final Part p = part(new URL(from, u.group(1)).toString(), r.find() ? r.group(1) : null, null);
                    parts.add(p);
                }
            } else if (!line.isEmpty() && !line.startsWith("#")) {
                final Part p = part(new URL(from, line).toString(), range, before);
                p.seconds = seconds == null ? "0" : seconds;
                p.gap = gap;
                parts.add(p);
                before = p;
                seconds = null;
                range = null;
                gap = false;
            }
        }
        if (!finished) {
            throw new Exception("This is a live broadcast, so it can't be saved");
        }
        if (before == null) {
            throw new IOException("The song's list of pieces is empty");
        }
    }

    private static Part part(final String url, final String range, final Part before) {
        final Part p = new Part();
        p.url = url;
        if (range != null) {
            final String[] r = range.split("@");
            p.length = Long.parseLong(r[0].trim());
            p.offset = r.length > 1 ? Long.parseLong(r[1].trim())
                    : before != null && before.url.equals(url) ? before.offset + before.length : 0;
        }
        return p;
    }

    /** The kind of file the pieces are (mp3, m4s, ts…), which tells the player how to read them. */
    String extension() {
        final String url = parts.get(parts.size() - 1).url.replaceFirst("[?#].*$", "");
        final int dot = url.lastIndexOf('.');
        final String e = dot < 0 ? "" : url.substring(dot + 1).toLowerCase(Locale.ROOT);
        return e.matches("[a-z0-9]{2,4}") ? e : "bin";
    }

    /** Fetches every piece into {@code to} and returns the index for a file called {@code fileName}. */
    String save(final OutputStream to, final String fileName, final Source source,
                final Downloads.Progress progress) throws IOException {
        final StringBuilder index = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:")
                .append(targetSeconds).append("\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n");
        long at = 0;
        int done = 0;
        for (final Part p : parts) {
            final long size = source.copy(p.url, p.offset, p.length, to);
            if (size <= 0 || (p.length > 0 && size != p.length)) {
                throw new IOException("The download stopped early");
            }
            if (p.seconds == null) {
                index.append("#EXT-X-MAP:URI=\"").append(fileName).append("\",BYTERANGE=\"")
                        .append(size).append('@').append(at).append("\"\n");
            } else {
                if (p.gap) {
                    index.append("#EXT-X-DISCONTINUITY\n");
                }
                index.append("#EXTINF:").append(p.seconds).append(",\n#EXT-X-BYTERANGE:")
                        .append(size).append('@').append(at).append('\n').append(fileName).append('\n');
            }
            at += size;
            progress.update((double) ++done / parts.size());
        }
        return index.append("#EXT-X-ENDLIST\n").toString();
    }
}
