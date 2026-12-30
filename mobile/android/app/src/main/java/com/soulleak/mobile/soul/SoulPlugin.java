package com.soulleak.mobile.soul;

import android.Manifest;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.ComponentName;
import android.content.ContentUris;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Rational;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * The bridge between the web UI and the native side: search/extraction (NewPipeExtractor) and the
 * background player (PlaybackService). Events: track, state, progress, autoplay, error, sleep.
 */
@CapacitorPlugin(name = "Soul", permissions = {
    @Permission(alias = "music", strings = {"android.permission.READ_MEDIA_AUDIO"}),
    @Permission(alias = "storage", strings = {Manifest.permission.READ_EXTERNAL_STORAGE})
})
public class SoulPlugin extends Plugin {

    private interface ServiceAction {
        JSObject run(PlaybackService service) throws Exception;
    }

    private final ExecutorService io = Executors.newFixedThreadPool(3);
    /** Downloads run one at a time, so they don't hold up searching. */
    private final ExecutorService saver = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Runnable> waiting = new ArrayList<>();
    private ListenableFuture<MediaController> controller;
    private CloudClient cloud;

    @Override
    public void load() {
        Downloads.init(getContext());
        Extractor.rememberMatchesIn(getContext());
        io.execute(Extractor::warmUp);
        cloud = new CloudClient(CloudClient.URL, SoulPlugin::cloudRequest, new SecretBox(getContext()));
        PlaybackService.setEvents((name, data) -> notifyListeners(name, data));
        main.post(this::connect);
    }

    @Override
    protected void handleOnDestroy() {
        PlaybackService.setEvents(null);
        main.post(() -> {
            if (controller != null) {
                MediaController.releaseFuture(controller);
                controller = null;
            }
        });
        io.shutdownNow();
        saver.shutdownNow();
    }

    /** Connecting a controller starts the service and lets Media3 manage its foreground state. */
    private void connect() {
        if (controller != null) {
            return;
        }
        final SessionToken token = new SessionToken(getContext(),
                new ComponentName(getContext(), PlaybackService.class));
        controller = new MediaController.Builder(getContext(), token).buildAsync();
        controller.addListener(() -> {
            final List<Runnable> run = new ArrayList<>(waiting);
            waiting.clear();
            for (final Runnable r : run) {
                r.run();
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    private void withService(final PluginCall call, final ServiceAction action) {
        main.post(() -> {
            final Runnable job = () -> {
                final PlaybackService s = PlaybackService.get();
                if (s == null) {
                    call.reject("Player is not ready");
                    return;
                }
                try {
                    final JSObject result = action.run(s);
                    call.resolve(result != null ? result : s.state(false));
                } catch (final Exception e) {
                    call.reject(e.getMessage(), e);
                }
            };
            if (PlaybackService.get() != null) {
                job.run();
            } else {
                waiting.add(job);
                connect();
            }
        });
    }

    private void background(final PluginCall call, final ServiceAction work) {
        io.execute(() -> {
            try {
                call.resolve(work.run(null));
            } catch (final Exception e) {
                call.reject(e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage(),
                        unreachable(e) ? "NETWORK" : null, e);
            }
        });
    }

    /** No answer from the service at all: no connection, or a network that blocks it. */
    private static boolean unreachable(final Throwable from) {
        for (Throwable t = from; t != null; t = t.getCause()) {
            if (t instanceof java.net.UnknownHostException || t instanceof java.net.SocketException
                    || t instanceof java.io.InterruptedIOException || t instanceof javax.net.ssl.SSLException) {
                return true;
            }
        }
        return false;
    }

    private static List<JSObject> tracks(final PluginCall call) throws Exception {
        final JSArray arr = call.getArray("tracks", new JSArray());
        final List<JSObject> list = new ArrayList<>();
        for (int i = 0; i < arr.length(); i++) {
            final JSONObject o = arr.optJSONObject(i);
            if (o != null && o.optString("url", "").length() > 0) {
                list.add(JSObject.fromJSONObject(o));
            }
        }
        return list;
    }

    // ------------------------------------------------------------ extraction

    @PluginMethod
    public void search(final PluginCall call) {
        final String query = call.getString("query", "");
        final String source = call.getString("source", "ytmusic");
        background(call, s -> Extractor.search(query, source));
    }

    @PluginMethod
    public void more(final PluginCall call) {
        final String token = call.getString("token", "");
        background(call, s -> Extractor.more(token));
    }

    @PluginMethod
    public void playlist(final PluginCall call) {
        final String url = call.getString("url", "");
        background(call, s -> Extractor.playlist(url));
    }

    @PluginMethod
    public void suggestions(final PluginCall call) {
        final String query = call.getString("query", "");
        final String source = call.getString("source", "ytmusic");
        background(call, s -> {
            final JSArray arr = new JSArray();
            for (final String q : Extractor.suggestions(query, source)) {
                arr.put(q);
            }
            final JSObject r = new JSObject();
            r.put("items", arr);
            return r;
        });
    }

    @PluginMethod
    public void soundcloudKey(final PluginCall call) {
        background(call, s -> {
            final JSObject r = new JSObject();
            r.put("id", Extractor.soundcloudKey());
            return r;
        });
    }

    // ------------------------------------------------------------ app updates

    @PluginMethod
    public void appInfo(final PluginCall call) {
        background(call, s -> {
            final JSObject r = new JSObject();
            r.put("version", Updater.version(getContext()));
            r.put("quietUpdates", Updater.quiet());
            return r;
        });
    }

    @PluginMethod
    public void installUpdate(final PluginCall call) {
        final String url = call.getString("url", "");
        final String sha256 = call.getString("sha256", "");
        background(call, s -> {
            final File apk = Updater.fetch(getContext(), url, sha256, fraction -> {
                final JSObject p = new JSObject();
                p.put("fraction", fraction);
                notifyListeners("update", p);
            });
            final JSObject r = new JSObject();
            r.put("needsPermission", !Updater.install(getContext(), apk));
            return r;
        });
    }

    // ------------------------------------------------------------ Soulleak Cloud

    private interface CloudAction {
        JSObject run() throws Exception;
    }

    private static CloudClient.Reply cloudRequest(final String method, final String url,
                                                  final Map<String, String> headers, final String body)
            throws IOException {
        final Request.Builder b = new Request.Builder().url(url);
        for (final Map.Entry<String, String> h : headers.entrySet()) {
            b.header(h.getKey(), h.getValue());
        }
        RequestBody send = null;
        if (body != null) {
            send = RequestBody.create(body.getBytes(StandardCharsets.UTF_8));
        } else if (!"GET".equals(method)) {
            send = RequestBody.create(new byte[0]);
        }
        try (Response r = NpDownloader.get().client().newCall(b.method(method, send).build()).execute()) {
            return new CloudClient.Reply(r.code(), r.body() == null ? "" : r.body().string());
        }
    }

    /** Problems come back as { ok: false, error, offline, signedOut }, like the desktop app's cloud calls. */
    private void cloudCall(final PluginCall call, final CloudAction action) {
        background(call, s -> {
            JSObject r;
            try {
                r = action.run();
                r.put("ok", true);
            } catch (final CloudClient.CloudException e) {
                r = new JSObject();
                r.put("ok", false);
                r.put("error", e.getMessage());
                r.put("offline", e.offline);
                r.put("signedOut", e.signedOut);
            }
            return r;
        });
    }

    private static JSObject text(final String text) {
        final JSObject r = new JSObject();
        r.put("text", text);
        return r;
    }

    @PluginMethod
    public void cloudStatus(final PluginCall call) {
        cloudCall(call, () -> JSObject.fromJSONObject(cloud.status()));
    }

    @PluginMethod
    public void cloudSignIn(final PluginCall call) {
        cloudCall(call, () -> JSObject.fromJSONObject(
                cloud.signIn(call.getString("username", ""), call.getString("password", ""))));
    }

    @PluginMethod
    public void cloudSignUp(final PluginCall call) {
        cloudCall(call, () -> JSObject.fromJSONObject(
                cloud.signUp(call.getString("username", ""), call.getString("password", ""))));
    }

    @PluginMethod
    public void cloudRecoveryNew(final PluginCall call) {
        cloudCall(call, () -> {
            final JSObject r = new JSObject();
            r.put("code", cloud.newRecoveryCode());
            return r;
        });
    }

    @PluginMethod
    public void cloudRecoveryReset(final PluginCall call) {
        cloudCall(call, () -> JSObject.fromJSONObject(cloud.resetPassword(call.getString("username", ""),
                call.getString("code", ""), call.getString("password", ""))));
    }

    @PluginMethod
    public void cloudSignOut(final PluginCall call) {
        cloudCall(call, () -> {
            cloud.signOut();
            return new JSObject();
        });
    }

    @PluginMethod
    public void cloudPull(final PluginCall call) {
        cloudCall(call, () -> text(cloud.pull()));
    }

    @PluginMethod
    public void cloudHead(final PluginCall call) {
        cloudCall(call, () -> text(cloud.head()));
    }

    @PluginMethod
    public void cloudPush(final PluginCall call) {
        cloudCall(call, () -> {
            final String at = cloud.push(call.getString("vault", ""), call.getString("expected", ""));
            final JSObject r = new JSObject();
            r.put("conflict", at == null);
            r.put("updatedAt", at == null ? "" : at);
            return r;
        });
    }

    // ------------------------------------------------------------ playback

    @PluginMethod
    public void setQueue(final PluginCall call) {
        final int index = call.getInt("index", 0);
        final boolean play = call.getBoolean("play", true);
        final long position = (long) (call.getDouble("position", 0d) * 1000);
        withService(call, s -> {
            s.setQueue(tracks(call), index, play, position);
            return null;
        });
    }

    @PluginMethod
    public void updateQueue(final PluginCall call) {
        final int index = call.getInt("index", 0);
        withService(call, s -> {
            s.updateQueue(tracks(call), index);
            return null;
        });
    }

    @PluginMethod
    public void playIndex(final PluginCall call) {
        final int index = call.getInt("index", 0);
        withService(call, s -> {
            s.playIndex(index, true, 0);
            return null;
        });
    }

    @PluginMethod
    public void play(final PluginCall call) {
        withService(call, s -> {
            s.play();
            return null;
        });
    }

    @PluginMethod
    public void pause(final PluginCall call) {
        withService(call, s -> {
            s.pause();
            return null;
        });
    }

    @PluginMethod
    public void toggle(final PluginCall call) {
        withService(call, s -> {
            s.toggle();
            return null;
        });
    }

    @PluginMethod
    public void next(final PluginCall call) {
        withService(call, s -> {
            s.next();
            return null;
        });
    }

    @PluginMethod
    public void previous(final PluginCall call) {
        withService(call, s -> {
            s.previous();
            return null;
        });
    }

    @PluginMethod
    public void seek(final PluginCall call) {
        final long ms = (long) (call.getDouble("position", 0d) * 1000);
        withService(call, s -> {
            s.seek(ms);
            return null;
        });
    }

    @PluginMethod
    public void stop(final PluginCall call) {
        withService(call, s -> {
            s.stop();
            return null;
        });
    }

    @PluginMethod
    public void setRepeat(final PluginCall call) {
        final String mode = call.getString("mode", "off");
        withService(call, s -> {
            s.setRepeat(mode);
            return null;
        });
    }

    @PluginMethod
    public void setAutoplay(final PluginCall call) {
        final boolean on = call.getBoolean("enabled", true);
        withService(call, s -> {
            s.setAutoplay(on);
            return null;
        });
    }

    @PluginMethod
    public void setEffects(final PluginCall call) {
        withService(call, s -> {
            final JSObject r = new JSObject();
            r.put("unsupported", s.setEffects(call.getData()));
            return r;
        });
    }

    @PluginMethod
    public void setSongData(final PluginCall call) {
        final JSObject fx = call.getObject("fx", new JSObject());
        final JSObject trims = call.getObject("trims", new JSObject());
        withService(call, s -> {
            s.setSongData(fx, trims);
            return null;
        });
    }

    @PluginMethod
    public void setCrossfade(final PluginCall call) {
        final double seconds = call.getDouble("seconds", 0d);
        withService(call, s -> {
            s.setCrossfade(seconds);
            return null;
        });
    }

    @PluginMethod
    public void setHold(final PluginCall call) {
        final boolean on = call.getBoolean("enabled", false);
        withService(call, s -> {
            s.setHold(on);
            return null;
        });
    }

    @PluginMethod
    public void levels(final PluginCall call) {
        withService(call, PlaybackService::levels);
    }

    /** Fades the music out like a record stopping, then closes the app. */
    @PluginMethod
    public void quit(final PluginCall call) {
        withService(call, s -> {
            s.windDown(() -> {
                final Activity a = getActivity();
                if (a != null) {
                    a.finishAndRemoveTask();
                }
            });
            return null;
        });
    }

    /** Shrinks Soulleak to a small floating window over other apps. */
    @PluginMethod
    public void pip(final PluginCall call) {
        main.post(() -> {
            try {
                final boolean ok = getActivity().enterPictureInPictureMode(
                        new PictureInPictureParams.Builder().setAspectRatio(new Rational(1, 1)).build());
                if (ok) {
                    call.resolve();
                } else {
                    call.reject("Floating windows are turned off for Soulleak in Android's settings");
                }
            } catch (final Exception e) {
                call.reject("This phone doesn't support floating windows", e);
            }
        });
    }

    // ------------------------------------------------------------ downloads

    @PluginMethod
    public void download(final PluginCall call) {
        final JSObject track = call.getObject("track", new JSObject());
        saver.execute(() -> {
            try {
                final JSObject saved = Downloads.save(track, fraction -> {
                    final JSObject p = new JSObject();
                    p.put("id", track.getString("id", ""));
                    p.put("fraction", fraction);
                    notifyListeners("download", p);
                });
                call.resolve(saved);
            } catch (final Exception e) {
                call.reject(e.getMessage() == null ? "Download failed" : e.getMessage(),
                        e instanceof SoundCloudSong.Busy ? "BUSY" : "FAILED", e);
            }
        });
    }

    @PluginMethod
    public void removeDownload(final PluginCall call) {
        final String url = call.getString("url", "");
        background(call, s -> {
            Downloads.remove(url);
            return Downloads.list();
        });
    }

    @PluginMethod
    public void downloads(final PluginCall call) {
        background(call, s -> Downloads.list());
    }

    // ------------------------------------------------------------ music already on the phone

    private String musicPermission() {
        return Build.VERSION.SDK_INT >= 33 ? "music" : "storage";
    }

    @PluginMethod
    public void localMusic(final PluginCall call) {
        if (getPermissionState(musicPermission()) != PermissionState.GRANTED) {
            requestPermissionForAlias(musicPermission(), call, "musicPermissionResult");
            return;
        }
        listLocalMusic(call);
    }

    @PermissionCallback
    private void musicPermissionResult(final PluginCall call) {
        if (getPermissionState(musicPermission()) == PermissionState.GRANTED) {
            listLocalMusic(call);
        } else {
            call.reject("Soulleak needs access to music on your phone. You can allow it in Android's settings.");
        }
    }

    private void listLocalMusic(final PluginCall call) {
        background(call, s -> {
            final JSArray items = new JSArray();
            final String[] columns = {MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE,
                    MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.DURATION,
                    MediaStore.Audio.Media.ALBUM_ID};
            try (Cursor c = getContext().getContentResolver().query(
                    MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, columns,
                    MediaStore.Audio.Media.IS_MUSIC + " != 0", null,
                    MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC")) {
                while (c != null && c.moveToNext()) {
                    final long id = c.getLong(0);
                    final String artist = c.getString(2);
                    final JSObject o = new JSObject();
                    o.put("type", "track");
                    o.put("id", "local:" + id);
                    o.put("url", ContentUris.withAppendedId(
                            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id).toString());
                    o.put("title", c.getString(1));
                    o.put("artist", artist == null || "<unknown>".equals(artist) ? "" : artist);
                    o.put("duration", c.getLong(3) / 1000);
                    o.put("thumb", ContentUris.withAppendedId(
                            Uri.parse("content://media/external/audio/albumart"), c.getLong(4)).toString());
                    o.put("source", "local");
                    items.put(o);
                }
            }
            final JSObject r = new JSObject();
            r.put("items", items);
            return r;
        });
    }

    // ------------------------------------------------------------ saving files

    /** Asks where to save, then writes the file. Takes name, mime and base64 data. */
    @PluginMethod
    public void saveFile(final PluginCall call) {
        final Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(call.getString("mime", "application/octet-stream"))
                .putExtra(Intent.EXTRA_TITLE, call.getString("name", "soulleak"));
        startActivityForResult(call, intent, "fileChosen");
    }

    @ActivityCallback
    private void fileChosen(final PluginCall call, final ActivityResult result) {
        if (call == null) {
            return;
        }
        final Uri uri = result.getData() == null ? null : result.getData().getData();
        final JSObject r = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        background(call, s -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri)) {
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            r.put("saved", true);
            return r;
        });
    }

    /** A cover as a data: address, for pictures the app draws itself (the web view may not read other sites' images). */
    @PluginMethod
    public void image(final PluginCall call) {
        final String url = call.getString("url", "");
        background(call, s -> {
            if (!url.startsWith("https://")) {
                throw new IOException("not a cover");
            }
            try (Response a = NpDownloader.get().client().newCall(new Request.Builder().url(url).build()).execute()) {
                final String type = a.header("Content-Type", "");
                if (!a.isSuccessful() || a.body() == null || !type.matches("image/(jpeg|png|webp)(;.*)?")
                        || a.body().contentLength() > 4_000_000) {
                    throw new IOException("no cover: " + a.code());
                }
                final JSObject r = new JSObject();
                r.put("data", "data:" + type.split(";")[0] + ";base64,"
                        + Base64.encodeToString(a.body().bytes(), Base64.NO_WRAP));
                return r;
            }
        });
    }

    /** Opens Android's share menu with a picture. */
    @PluginMethod
    public void shareImage(final PluginCall call) {
        final byte[] png = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        background(call, s -> {
            final File dir = new File(getContext().getCacheDir(), "shared");
            dir.mkdirs();
            final File f = new File(dir, "soul-playback.png");
            try (OutputStream out = new java.io.FileOutputStream(f)) {
                out.write(png);
            }
            final Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", f);
            final Intent send = new Intent(Intent.ACTION_SEND).setType("image/png")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.setClipData(android.content.ClipData.newRawUri("", uri)); // lets the menu show a preview
            getActivity().startActivity(Intent.createChooser(send, null));
            return new JSObject();
        });
    }

    @PluginMethod
    public void duck(final PluginCall call) {
        final double seconds = call.getDouble("seconds", 3.5d);
        withService(call, s -> {
            s.duck(seconds);
            return null;
        });
    }

    @PluginMethod
    public void setSleepTimer(final PluginCall call) {
        final double minutes = call.getDouble("minutes", 0d);
        withService(call, s -> {
            s.setSleepTimer(minutes);
            return null;
        });
    }

    @PluginMethod
    public void getState(final PluginCall call) {
        withService(call, s -> s.state(true));
    }
}
