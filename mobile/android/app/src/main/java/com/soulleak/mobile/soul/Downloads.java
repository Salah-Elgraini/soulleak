package com.soulleak.mobile.soul;

import android.content.Context;
import android.net.Uri;
import android.text.TextUtils;
import android.util.Log;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.HttpDataSource;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import okhttp3.Request;
import okhttp3.Response;

/**
 * Songs saved for offline listening. Each one is an audio file, its cover, and a small JSON file with the
 * track's details, in the app's private storage (removed with the app).
 */
@OptIn(markerClass = UnstableApi.class)
public final class Downloads {

    public interface Progress {
        void update(double fraction);
    }

    /** YouTube slows down long single requests, so audio is fetched in pieces. */
    private static final long PIECE = 1024 * 1024;

    private static File dir;
    private static final Set<String> CANCELLED = ConcurrentHashMap.newKeySet();

    private Downloads() { }

    public static synchronized void init(final Context context) {
        if (dir == null) {
            dir = new File(context.getApplicationContext().getFilesDir(), "downloads");
        }
        dir.mkdirs();
    }

    private static String name(final String id) {
        try {
            final byte[] h = MessageDigest.getInstance("SHA-256").digest(id.getBytes(StandardCharsets.UTF_8));
            final StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 16; i++) {
                sb.append(String.format("%02x", h[i]));
            }
            return sb.toString();
        } catch (final Exception e) {
            return Integer.toHexString(id.hashCode());
        }
    }

    private static File audio(final String id) {
        return new File(dir, name(id) + ".audio");
    }

    private static File cover(final String id) {
        return new File(dir, name(id) + ".jpg");
    }

    private static File meta(final String id) {
        return new File(dir, name(id) + ".json");
    }

    /** The saved copy of a track (by {@link Extractor#idFor}), or null. The JSON is written last, so it marks a finished download. */
    public static JSObject find(final String id) {
        if (dir == null || TextUtils.isEmpty(id) || !meta(id).exists() || !audio(id).exists()) {
            return null;
        }
        return read(meta(id));
    }

    public static Uri audioUri(final String id) {
        return Uri.fromFile(audio(id));
    }

    private static JSObject read(final File f) {
        try (InputStream in = new FileInputStream(f)) {
            final ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out);
            return new JSObject(out.toString("UTF-8"));
        } catch (final Exception e) {
            return null;
        }
    }

    public static JSObject list() {
        final JSArray items = new JSArray();
        long bytes = 0;
        final File[] files = dir == null ? null : dir.listFiles();
        if (files != null) {
            for (final File f : files) {
                bytes += f.length();
                if (f.getName().endsWith(".json")) {
                    final JSObject o = read(f);
                    if (o != null) {
                        items.put(o);
                    }
                }
            }
        }
        final JSObject r = new JSObject();
        r.put("items", items);
        r.put("bytes", bytes);
        return r;
    }

    public static void remove(final String url) {
        final String id = Extractor.idFor(url);
        CANCELLED.add(id);
        final JSObject saved = read(meta(id));
        final String pieces = saved == null ? "" : saved.getString("pieces", "");
        if (!TextUtils.isEmpty(pieces)) {
            new File(dir, new File(pieces).getName()).delete();
        }
        meta(id).delete();
        audio(id).delete();
        cover(id).delete();
    }

    /** Blocking. Resolves the track, saves its audio and cover, and returns the saved details. */
    public static JSObject save(final JSObject track, final Progress progress) throws Exception {
        final String id = Extractor.idFor(track.getString("url"));
        final JSObject have = find(id);
        if (have != null) {
            return have;
        }
        CANCELLED.remove(id);
        final File part = new File(dir, name(id) + ".part");
        Extractor.Resolved r = resolvePatiently(track, id);
        String pieces = null;
        try {
            for (int attempt = 1; ; attempt++) {
                try {
                    if (r.hls) {
                        pieces = fetchPieces(r.streamUrl, part, id, progress);
                    } else {
                        fetch(Uri.parse(r.streamUrl), part, id, progress);
                    }
                    break;
                } catch (final IOException e) {
                    if (CANCELLED.contains(id)) {
                        throw e;
                    }
                    Log.w("SoulPlayback", "download of " + id + ", try " + attempt + " (way " + r.way + ", "
                            + Uri.parse(r.streamUrl).getHost() + "): " + e.getMessage());
                    final boolean refused = refused(e);
                    if (attempt >= 4) {
                        throw refused ? refusal(r) : e;
                    }
                    if (refused) {
                        // The address was turned down: get a new one, another way each time.
                        Extractor.forget(track.getString("url"));
                    } else {
                        Thread.sleep(1000L * attempt);
                    }
                    if (refused && attempt == 3) {
                        Extractor.Resolved other = null;
                        try {
                            other = Extractor.otherUpload(track, r.pageUrl);
                        } catch (final Exception none) {
                            Log.w("SoulPlayback", "no other upload of " + id + ": " + none.getMessage());
                        }
                        if (other == null) {
                            throw refusal(r);
                        }
                        r = other;
                    } else {
                        r = resolvePatiently(track, id);
                    }
                }
            }
            if (!part.renameTo(audio(id))) {
                throw new IOException("Couldn't save the file");
            }
        } finally {
            part.delete();
        }

        final JSObject saved = JSObject.fromJSONObject(track);
        final String thumb = track.getString("thumb", "").startsWith("http")
                ? track.getString("thumb", "") : r.thumb;
        if (!TextUtils.isEmpty(thumb) && saveCover(thumb, cover(id))) {
            saved.put("cover", Uri.fromFile(cover(id)).toString());
        }
        if (saved.optLong("duration", 0) <= 0) {
            saved.put("duration", r.duration);
        }
        saved.put("savedAt", System.currentTimeMillis());
        saved.put("bytes", audio(id).length() + (pieces == null ? 0 : new File(dir, pieces).length()));
        if (pieces != null) {
            saved.put("pieces", pieces);
        }
        try (OutputStream out = new FileOutputStream(meta(id))) {
            out.write(saved.toString().getBytes(StandardCharsets.UTF_8));
        }
        return saved;
    }

    /** Until then, SoundCloud has already shown that waiting doesn't help. */
    private static volatile long busyUntil;

    /** When SoundCloud wants fewer requests, waits (longer each time) before asking again, then tries YouTube. */
    private static Extractor.Resolved resolvePatiently(final JSObject track, final String id) throws Exception {
        for (final int seconds : new int[] {5, 20, 60}) {
            if (System.currentTimeMillis() < busyUntil) {
                break;
            }
            try {
                return Extractor.resolveTrack(track, false);
            } catch (final SoundCloudSong.Busy e) {
                Log.w("SoulPlayback", "SoundCloud is busy, waiting " + seconds + " s");
                for (int i = 0; i < seconds; i++) {
                    if (CANCELLED.contains(id)) {
                        throw new IOException("Cancelled");
                    }
                    Thread.sleep(1000);
                }
            }
        }
        try {
            return Extractor.resolveAnyway(track);
        } catch (final SoundCloudSong.Busy e) {
            busyUntil = System.currentTimeMillis() + 10 * 60_000;
            throw e;
        }
    }

    private static boolean refused(final Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof HttpDataSource.InvalidResponseCodeException) {
                final int code = ((HttpDataSource.InvalidResponseCodeException) t).responseCode;
                return code == 401 || code == 403 || code == 404 || code == 410;
            }
        }
        return false;
    }

    private static Exception refusal(final Extractor.Resolved r) {
        return new Exception((r.pageUrl != null && r.pageUrl.contains("soundcloud") ? "SoundCloud" : "YouTube")
                + " refused every try. Try again later");
    }

    /**
     * A song sent in pieces: they go into one file, and {@code index} says where each one is.
     *
     * @return the name of the file with the pieces
     */
    private static String fetchPieces(final String url, final File index, final String id,
                                      final Progress progress) throws Exception {
        final HlsSaver.Source source = new HlsSaver.Source() {
            @Override
            public String text(final String at) throws IOException {
                final ByteArrayOutputStream out = new ByteArrayOutputStream();
                copy(at, 0, -1, out);
                return out.toString("UTF-8");
            }

            @Override
            public long copy(final String at, final long offset, final long length, final OutputStream to)
                    throws IOException {
                return piece(at, offset, length, id, to);
            }
        };
        final HlsSaver song = HlsSaver.open(url, source);
        final File media = new File(dir, name(id) + "." + song.extension());
        boolean ok = false;
        try {
            final String list;
            try (OutputStream out = new FileOutputStream(media)) {
                list = song.save(out, media.getName(), source, progress);
            }
            try (OutputStream out = new FileOutputStream(index)) {
                out.write(list.getBytes(StandardCharsets.UTF_8));
            }
            ok = true;
            return media.getName();
        } finally {
            if (!ok) {
                media.delete();
            }
        }
    }

    /** One piece, held in memory until it is whole so that a dropped connection can be tried again. */
    private static long piece(final String url, final long offset, final long length, final String id,
                              final OutputStream to) throws IOException {
        final DataSource source = StreamDataSource.http().createDataSource();
        final byte[] buf = new byte[64 * 1024];
        for (int attempt = 1; ; attempt++) {
            if (CANCELLED.contains(id)) {
                throw new IOException("Cancelled");
            }
            final ByteArrayOutputStream whole = new ByteArrayOutputStream();
            try {
                try {
                    source.open(new DataSpec.Builder().setUri(Uri.parse(url)).setPosition(offset)
                            .setLength(length < 0 ? C.LENGTH_UNSET : length).build());
                    int n;
                    while ((n = source.read(buf, 0, buf.length)) != C.RESULT_END_OF_INPUT) {
                        whole.write(buf, 0, n);
                    }
                } finally {
                    source.close();
                }
            } catch (final IOException e) {
                if (attempt >= 3 || refused(e)) {
                    throw e;
                }
                try {
                    Thread.sleep(600L * attempt);
                } catch (final InterruptedException stop) {
                    throw new IOException("Cancelled");
                }
                continue;
            }
            whole.writeTo(to);
            return whole.size();
        }
    }

    private static void fetch(final Uri uri, final File to, final String id, final Progress progress)
            throws IOException {
        final DataSource source = StreamDataSource.http().createDataSource();
        long total = C.LENGTH_UNSET;
        try {
            total = Long.parseLong(uri.getQueryParameter("clen")); // YouTube's addresses say the size
        } catch (final Exception unknown) {
            try {
                total = source.open(new DataSpec.Builder().setUri(uri).build());
            } finally {
                source.close();
            }
        }
        long done = 0;
        final byte[] buf = new byte[64 * 1024];
        try (OutputStream out = new FileOutputStream(to)) {
            while (total == C.LENGTH_UNSET || done < total) {
                final DataSpec.Builder spec = new DataSpec.Builder().setUri(uri).setPosition(done);
                if (total != C.LENGTH_UNSET) {
                    spec.setLength(Math.min(PIECE, total - done));
                }
                final long before = done;
                try {
                    source.open(spec.build());
                    int n;
                    while ((n = source.read(buf, 0, buf.length)) != C.RESULT_END_OF_INPUT) {
                        if (CANCELLED.contains(id)) {
                            throw new IOException("Cancelled");
                        }
                        out.write(buf, 0, n);
                        done += n;
                    }
                } finally {
                    source.close();
                }
                if (total == C.LENGTH_UNSET) {
                    break;
                }
                if (done == before) {
                    throw new IOException("The download stopped early");
                }
                progress.update((double) done / total);
            }
        }
        if (done == 0) {
            throw new IOException("Nothing was downloaded");
        }
    }

    private static boolean saveCover(final String url, final File to) {
        try (Response res = NpDownloader.get().client()
                .newCall(new Request.Builder().url(url).build()).execute()) {
            if (!res.isSuccessful() || res.body() == null) {
                return false;
            }
            try (InputStream in = res.body().byteStream(); OutputStream out = new FileOutputStream(to)) {
                copy(in, out);
            }
            return true;
        } catch (final Exception e) {
            to.delete();
            return false;
        }
    }

    private static void copy(final InputStream in, final OutputStream out) throws IOException {
        final byte[] buf = new byte[16 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
        }
    }
}
