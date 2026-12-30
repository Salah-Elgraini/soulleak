package com.soulleak.mobile.soul;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.media.audiofx.BassBoost;
import android.media.audiofx.PresetReverb;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.AuxEffectInfo;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.source.ClippingMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Locale;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.BooleanSupplier;

/**
 * Background playback. Owns the ExoPlayer, the media session (notification, lock screen, headset
 * buttons, Bluetooth) and the play queue, so music keeps going with the screen off.
 *
 * The queue is a list of track objects (url, title, artist, thumb, duration, id). Tracks are resolved
 * to a stream URL just before they play; the next one is resolved ahead and appended to the player so
 * the change of song is gapless. The player therefore holds at most two items: [current, next].
 *
 * Every public method must be called on the main thread.
 */
@OptIn(markerClass = UnstableApi.class)
public class PlaybackService extends MediaSessionService {

    private static final String TAG = "SoulPlayback";

    /** Receives events for the web UI. */
    public interface Events {
        void emit(String name, JSObject data);
    }

    private static PlaybackService instance;
    private static Events events;

    public static PlaybackService get() {
        return instance;
    }

    public static void setEvents(@Nullable final Events e) {
        events = e;
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();

    private ExoPlayer exo;
    private MediaSession session;

    // ---- queue state
    private final List<JSObject> queue = new ArrayList<>();
    private int index = -1;
    /** Logical queue index of the player's second item, or -1 if nothing is lined up. */
    private int lined = -1;
    /** Bumped whenever the current track changes, so stale resolutions are dropped. */
    private volatile int playToken;
    /** Bumped whenever the queue or the current track changes, for look-ahead resolutions. */
    private volatile int queueToken;
    private boolean resolving;
    /** Whether the track being resolved should start playing once it's ready. */
    private boolean pendingPlay;
    /** Times the current song has been started over after its stream failed. */
    private int retries;
    /** When a song was last chosen, to spot quick skipping. */
    private long chosenAt;
    /** The play token whose related songs were asked for. */
    private int relatedFor = -1;
    /** For noticing a stream that has stopped sending. */
    private long stalledSince;
    private long stalledAt = -1;
    private int failuresInARow;
    private boolean autoplay = true;
    private boolean repeatAll;
    private List<JSObject> currentRelated = new ArrayList<>();
    private List<JSObject> radio = new ArrayList<>();

    // ---- effects
    private final SpatialAudioProcessor spatial = new SpatialAudioProcessor();
    private final FxAudioProcessor fx = new FxAudioProcessor();
    /** The effects for every song that has none of its own. */
    private JSONObject globalFx = new JSONObject();
    /** Per-song effects and trims, keyed by track id. */
    private JSONObject songFx = new JSONObject();
    private JSONObject songTrims = new JSONObject();
    private JSArray unsupported = new JSArray();

    // ---- crossfade: a second player finishes the old song while the main one starts the next
    private final SpatialAudioProcessor tailSpatial = new SpatialAudioProcessor();
    private final FxAudioProcessor tailFx = new FxAudioProcessor();
    private ExoPlayer tail;
    private boolean tailPrepared;
    private boolean fadeScheduled;
    private long crossfadeMs;
    private long fadeStartedAt = -1;
    private final Runnable startFade = this::startCrossfade;
    private final Runnable pulse = new Runnable() {
        @Override
        public void run() {
            crossfadeStep();
            main.postDelayed(this, tailPrepared || fadeStartedAt >= 0 ? 50 : 500);
        }
    };

    /** Listen Together guests wait for the host to pick the next song. */
    private boolean hold;
    private boolean quitting;
    private PresetReverb reverb;
    private BassBoost bassBoost;
    private float reverbLevel;
    private float bassLevel;

    // ---- listening stats / progress
    private long lastTick;
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tick();
            main.postDelayed(this, 1000);
        }
    };

    private final Runnable sleep = () -> {
        if (exo != null) {
            exo.pause();
        }
        emit("sleep", new JSObject());
    };

    // ================================================================ lifecycle

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        Downloads.init(this);
        Extractor.rememberMatchesIn(this);
        exo = buildPlayer(fx, spatial, true);
        exo.addListener(new PlayerEvents());

        // The session sees a player whose previous/next walk Soulleak's queue, not just the two
        // items ExoPlayer holds.
        final Player sessionPlayer = new ForwardingPlayer(exo) {
            @Override
            public void seekToNext() {
                next();
            }

            @Override
            public void seekToNextMediaItem() {
                next();
            }

            @Override
            public void seekToPrevious() {
                previous();
            }

            @Override
            public void seekToPreviousMediaItem() {
                previous();
            }

            @Override
            public boolean hasNextMediaItem() {
                return nextIndex(false) >= 0 || super.hasNextMediaItem();
            }

            @Override
            public boolean hasPreviousMediaItem() {
                return index > 0 || super.hasPreviousMediaItem();
            }

            @Override
            public Commands getAvailableCommands() {
                return super.getAvailableCommands().buildUpon()
                        .add(COMMAND_SEEK_TO_NEXT)
                        .add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        .add(COMMAND_SEEK_TO_PREVIOUS)
                        .add(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                        .build();
            }

            @Override
            public boolean isCommandAvailable(final int command) {
                if (command == COMMAND_SEEK_TO_NEXT
                        || command == COMMAND_SEEK_TO_NEXT_MEDIA_ITEM
                        || command == COMMAND_SEEK_TO_PREVIOUS
                        || command == COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                    return true;
                }
                return super.isCommandAvailable(command);
            }
        };

        final MediaSession.Builder builder = new MediaSession.Builder(this, sessionPlayer);
        final Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            builder.setSessionActivity(PendingIntent.getActivity(this, 0, launch,
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
        session = builder.build();

        lastTick = SystemClock.elapsedRealtime();
        main.post(ticker);
        main.post(pulse);
    }

    private ExoPlayer buildPlayer(final FxAudioProcessor effects, final SpatialAudioProcessor orbit,
                                  final boolean isMain) {
        final AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
        // Our own audio sink, so the equalizer, echo, distortion and 8D stages sit in ExoPlayer's chain.
        final DefaultRenderersFactory renderers = new DefaultRenderersFactory(this) {
            @Override
            protected AudioSink buildAudioSink(final Context context, final boolean enableFloatOutput,
                                               final boolean enableAudioTrackPlaybackParams) {
                return new DefaultAudioSink.Builder(context)
                        .setEnableFloatOutput(enableFloatOutput)
                        .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                        .setAudioProcessors(new AudioProcessor[] {effects, orbit})
                        .build();
            }
        };
        return new ExoPlayer.Builder(this, renderers)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(StreamDataSource.factory(this))
                        .setLoadErrorHandlingPolicy(new QuickRefusal()))
                .setLoadControl(new DefaultLoadControl.Builder()
                        .setBufferDurationsMs(50_000, 50_000, 500, 1500).build())
                .setAudioAttributes(attrs, isMain) // only the main player manages audio focus
                .setHandleAudioBecomingNoisy(isMain)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull final MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    @Override
    public void onTaskRemoved(@Nullable final Intent rootIntent) {
        // Swiping the app away keeps the music going if it's playing; otherwise shut down.
        if (exo == null || !exo.getPlayWhenReady() || exo.getMediaItemCount() == 0
                || exo.getPlaybackState() == Player.STATE_ENDED) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        io.shutdownNow();
        releaseEffects();
        if (session != null) {
            session.release();
            session = null;
        }
        if (tail != null) {
            tail.release();
            tail = null;
        }
        if (exo != null) {
            exo.release();
            exo = null;
        }
        if (instance == this) {
            instance = null;
        }
        super.onDestroy();
    }

    // ================================================================ queue API

    /** Replace the whole queue and start (or cue) track {@code start}. */
    public void setQueue(final List<JSObject> tracks, final int start, final boolean play,
                         final long positionMs) {
        queue.clear();
        queue.addAll(tracks);
        if (queue.isEmpty()) {
            stop();
            return;
        }
        playIndex(clamp(start), play, positionMs);
    }

    /**
     * Replace the queue without interrupting the current song (reorder, shuffle, add, remove).
     * {@code current} is where the playing song now sits in the new list.
     */
    public void updateQueue(final List<JSObject> tracks, final int current) {
        queue.clear();
        queue.addAll(tracks);
        if (queue.isEmpty()) {
            stop();
            return;
        }
        index = clamp(current);
        queueToken++;
        dropLinedUp();
        lineUpNext();
        emitState();
    }

    public void playIndex(final int i, final boolean play, final long positionMs) {
        if (i < 0 || i >= queue.size()) {
            return;
        }
        endCrossfade();
        index = i;
        final int token = ++playToken;
        queueToken++;
        lined = -1;
        retries = 0;
        stalledAt = -1;
        resolving = true;
        pendingPlay = play;
        final JSObject track = queue.get(i);
        // Pause rather than clear: an empty player would drop the service out of the foreground,
        // and Android may not let it back in while the screen is off.
        exo.pause();
        emitTrack();

        final String url = track.getString("url");
        final long now = SystemClock.elapsedRealtime();
        final boolean skipping = now - chosenAt < 500;
        chosenAt = now;
        io.execute(() -> {
            try {
                if (skipping) {
                    Thread.sleep(300); // tapping through songs: only look up the one that's kept
                    if (token != playToken) {
                        return;
                    }
                }
                final Extractor.Resolved r = resolveSteadily(track, () -> token == playToken);
                main.post(() -> {
                    if (token != playToken || exo == null) {
                        return;
                    }
                    resolving = false;
                    failuresInARow = 0;
                    fill(track, r);
                    currentRelated = new ArrayList<>(r.related);
                    final MediaItem item = buildItem(track, r, !Boolean.TRUE.equals(track.opt("noTrim")));
                    exo.setMediaItem(item, Math.max(0L, positionMs - clipStart(item)));
                    exo.prepare();
                    exo.setPlayWhenReady(pendingPlay);
                    emitTrack();
                    lineUpNext();
                });
            } catch (final Exception e) {
                Log.w(TAG, "resolve failed: " + url, e);
                main.post(() -> {
                    if (token != playToken) {
                        return;
                    }
                    resolving = false;
                    failed(track, e);
                });
            }
        });
    }

    /** A dropped connection gets a second chance before the song counts as failed. */
    private static Extractor.Resolved resolveSteadily(final JSObject track, final BooleanSupplier wanted)
            throws Exception {
        try {
            return Extractor.resolveTrack(track, false);
        } catch (final IOException e) {
            Thread.sleep(800);
            if (!wanted.getAsBoolean()) {
                throw e;
            }
            return Extractor.resolveAnyway(track);
        }
    }

    public void play() {
        if (exo == null) {
            return;
        }
        if (resolving) {
            pendingPlay = true;
            emitState();
            return;
        }
        if (exo.getMediaItemCount() == 0 && index >= 0) {
            playIndex(index, true, 0);
            return;
        }
        if (exo.getPlaybackState() == Player.STATE_ENDED) {
            exo.seekTo(0, 0);
        }
        exo.play();
    }

    public void pause() {
        pendingPlay = false;
        if (exo != null) {
            exo.pause();
        }
        if (resolving) {
            emitState();
        }
    }

    public void toggle() {
        if (exo == null) {
            return;
        }
        final boolean playing = resolving ? pendingPlay
                : exo.getPlayWhenReady() && exo.getPlaybackState() != Player.STATE_ENDED;
        if (playing) {
            pause();
        } else {
            play();
        }
    }

    public void seek(final long ms) {
        if (exo != null && exo.getMediaItemCount() > 0) {
            endCrossfade();
            exo.seekTo(0, Math.max(0L, ms - clipStart(exo.getCurrentMediaItem())));
        }
    }

    public void next() {
        if (exo == null) {
            return;
        }
        endCrossfade();
        if (lined >= 0 && exo.getMediaItemCount() > 1) {
            exo.seekTo(1, 0); // gapless jump to the lined-up song; see onMediaItemTransition
            exo.play();
            return;
        }
        final int n = nextIndex(true);
        if (n >= 0) {
            playIndex(n, true, 0);
        }
    }

    public void previous() {
        if (exo == null) {
            return;
        }
        endCrossfade();
        if (exo.getCurrentPosition() > 3000 || index <= 0) {
            exo.seekTo(0, 0);
            return;
        }
        playIndex(index - 1, true, 0);
    }

    public void stop() {
        endCrossfade();
        playToken++;
        queueToken++;
        index = -1;
        lined = -1;
        resolving = false;
        if (exo != null) {
            exo.stop();
            exo.clearMediaItems();
        }
        emitState();
    }

    public void setRepeat(final String mode) {
        repeatAll = "all".equals(mode);
        exo.setRepeatMode("one".equals(mode) ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
        queueToken++;
        dropLinedUp();
        lineUpNext();
        emitState();
    }

    public void setAutoplay(final boolean on) {
        autoplay = on;
        if (lined < 0) {
            lineUpNext();
        }
    }

    public void setSleepTimer(final double minutes) {
        main.removeCallbacks(sleep);
        if (minutes > 0) {
            main.postDelayed(sleep, (long) (minutes * 60_000));
        }
    }

    // ================================================================ effects

    /**
     * Effects for every song without its own. Keys: speed, pitch (factors), reverb, bass, spatial, echo,
     * distortion (0..1), eq3 [low, mid, high] and eq10 (dB, -12..12).
     *
     * @return names of effects this device could not apply
     */
    public JSArray setEffects(final JSONObject effects) {
        globalFx = effects;
        applyEffects();
        return unsupported;
    }

    /** Per-song effects ({id: effects}) and trims ({id: {start, end}} in seconds). */
    public void setSongData(final JSONObject effects, final JSONObject trims) {
        songFx = effects;
        songTrims = trims;
        applyEffects();
        if (index < 0 || index >= queue.size() || resolving || exo.getMediaItemCount() == 0) {
            return;
        }
        final MediaItem now = exo.getCurrentMediaItem();
        final long[] clip = clipFor(queue.get(index));
        if (now != null && (now.clippingConfiguration.startPositionMs != clip[0]
                || now.clippingConfiguration.endPositionMs != clip[1])) {
            queue.get(index).remove("noTrim");
            playIndex(index, exo.getPlayWhenReady(), exo.getCurrentPosition() + clipStart(now));
        } else {
            queueToken++;
            dropLinedUp();
            lineUpNext();
        }
    }

    private void applyEffects() {
        if (exo == null || quitting) {
            return;
        }
        JSONObject e = globalFx;
        if (index >= 0 && index < queue.size()) {
            final JSONObject own = songFx.optJSONObject(queue.get(index).getString("id", ""));
            if (own != null) {
                e = own;
            }
        }
        exo.setPlaybackParameters(new PlaybackParameters(
                (float) Math.max(0.25, Math.min(3, e.optDouble("speed", 1))),
                (float) Math.max(0.25, Math.min(3, e.optDouble("pitch", 1)))));
        reverbLevel = (float) Math.max(0, Math.min(1, e.optDouble("reverb", 0)));
        bassLevel = (float) Math.max(0, Math.min(1, e.optDouble("bass", 0)));
        spatial.setAmount((float) e.optDouble("spatial", 0));
        fx.setParams(gains(e.optJSONArray("eq3")), gains(e.optJSONArray("eq10")),
                e.optDouble("echo", 0), e.optDouble("distortion", 0), e.optDouble("bassEnhance", 0));
        final JSArray failed = new JSArray();
        if (!applyReverb()) {
            failed.put("reverb");
        }
        if (!applyBass()) {
            failed.put("bass");
        }
        unsupported = failed;
    }

    private static double[] gains(final JSONArray a) {
        if (a == null) {
            return null;
        }
        final double[] out = new double[a.length()];
        for (int i = 0; i < out.length; i++) {
            out[i] = a.optDouble(i, 0);
        }
        return out;
    }

    /** Bass, mid and treble loudness right now, for the beat wave. */
    public JSObject levels() {
        final float[] l = exo != null && exo.isPlaying() ? fx.currentLevels() : new float[3];
        final JSObject r = new JSObject();
        r.put("low", l[0]);
        r.put("mid", l[1]);
        r.put("high", l[2]);
        return r;
    }

    public void setHold(final boolean on) {
        if (hold == on) {
            return;
        }
        hold = on;
        queueToken++;
        if (on) {
            endCrossfade();
            dropLinedUp();
        } else {
            lineUpNext();
        }
    }

    // ================================================================ crossfade

    public void setCrossfade(final double seconds) {
        crossfadeMs = (long) (Math.max(0, Math.min(12, seconds)) * 1000);
        endCrossfade();
    }

    private void crossfadeStep() {
        if (exo == null) {
            return;
        }
        if (fadeStartedAt >= 0) {
            final double t = (SystemClock.elapsedRealtime() - fadeStartedAt) / (double) Math.max(1, crossfadeMs);
            if (t >= 1) {
                endCrossfade();
            } else {
                exo.setVolume((float) Math.sin(t * Math.PI / 2)); // equal-power curves
                tail.setVolume((float) Math.cos(t * Math.PI / 2));
            }
            return;
        }
        if (crossfadeMs <= 0 || hold || !exo.isPlaying() || lined < 0 || exo.getMediaItemCount() < 2
                || exo.getRepeatMode() == Player.REPEAT_MODE_ONE) {
            return;
        }
        final long duration = exo.getDuration();
        if (duration == C.TIME_UNSET || duration < Math.max(crossfadeMs * 2, 20_000)) {
            return;
        }
        final float speed = Math.max(0.1f, exo.getPlaybackParameters().speed);
        final long untilFade = (long) ((duration - exo.getCurrentPosition()) / speed) - crossfadeMs;
        if (untilFade < -400) {
            return; // seeked into the last seconds: just let it end
        }
        if (!tailPrepared && untilFade < 8000) {
            prepareTail(duration - (long) (crossfadeMs * speed));
        } else if (tailPrepared && !fadeScheduled && untilFade < 200) {
            fadeScheduled = true;
            main.postDelayed(startFade, Math.max(0, untilFade));
        }
    }

    private void prepareTail(final long from) {
        final MediaItem item = exo.getCurrentMediaItem();
        if (item == null) {
            return;
        }
        if (tail == null) {
            tail = buildPlayer(tailFx, tailSpatial, false);
        }
        tail.setPlayWhenReady(false);
        tail.setVolume(1f);
        tail.setPlaybackParameters(exo.getPlaybackParameters());
        tailSpatial.setAmount(spatial.getAmount());
        tailFx.copyParams(fx);
        if (reverb != null) {
            tail.setAuxEffectInfo(new AuxEffectInfo(reverb.getId(), reverbLevel));
        }
        tail.setMediaItem(item, Math.max(0, from));
        tail.prepare();
        tailPrepared = true;
    }

    private void startCrossfade() {
        fadeScheduled = false;
        if (exo == null || tail == null || !tailPrepared || lined < 0 || !exo.isPlaying()
                || exo.getMediaItemCount() < 2 || exo.getCurrentMediaItemIndex() != 0
                || tail.getPlaybackState() != Player.STATE_READY) {
            endCrossfade(); // not ready in time: the change is simply gapless
            return;
        }
        fadeStartedAt = SystemClock.elapsedRealtime();
        tail.play();
        exo.setVolume(0f);
        exo.seekTo(1, 0); // see onMediaItemTransition
    }

    private void endCrossfade() {
        main.removeCallbacks(startFade);
        fadeScheduled = false;
        tailPrepared = false;
        fadeStartedAt = -1;
        if (tail != null) {
            tail.stop();
            tail.clearMediaItems();
        }
        if (exo != null && !quitting) {
            exo.setVolume(1f);
        }
    }

    private Runnable ducking;

    /** Turns the music down to a quarter for a moment (a rank ceremony has its own sound), then back up. */
    public void duck(final double seconds) {
        if (ducking != null) {
            main.removeCallbacks(ducking);
        }
        final long from = SystemClock.elapsedRealtime();
        final double hold = Math.max(0, Math.min(15, seconds)) * 1000;
        ducking = new Runnable() {
            @Override
            public void run() {
                if (exo == null || quitting || fadeStartedAt >= 0) {
                    ducking = null; // a crossfade or the goodbye sets the volume itself
                    return;
                }
                final double t = SystemClock.elapsedRealtime() - from;
                final double down = t < 250 ? t / 250 : t < 250 + hold ? 1 : 1 - (t - 250 - hold) / 1800;
                exo.setVolume((float) (1 - 0.75 * Math.max(0, down)));
                if (down > 0 || t < 250) {
                    main.postDelayed(this, 40);
                } else {
                    ducking = null;
                }
            }
        };
        main.post(ducking);
    }

    /** The desktop app's goodbye: speed and pitch sink while the volume fades, then everything stops. */
    public void windDown(final Runnable done) {
        endCrossfade();
        if (exo == null || !exo.isPlaying()) {
            stop();
            done.run();
            return;
        }
        quitting = true;
        final PlaybackParameters from = exo.getPlaybackParameters();
        final int steps = 32;
        for (int i = 1; i <= steps; i++) {
            final float t = i / (float) steps;
            main.postDelayed(() -> {
                if (exo != null) {
                    final float sink = 1 - 0.65f * t;
                    exo.setPlaybackParameters(new PlaybackParameters(
                            Math.max(0.1f, from.speed * sink), Math.max(0.1f, from.pitch * sink)));
                    exo.setVolume((1 - t) * (1 - t));
                }
            }, i * 50L);
        }
        main.postDelayed(() -> {
            quitting = false;
            stop();
            if (exo != null) {
                exo.setVolume(1f);
            }
            applyEffects();
            done.run();
        }, steps * 50L + 100);
    }

    // ================================================================ trims

    private long[] clipFor(final JSObject track) {
        final JSONObject t = songTrims.optJSONObject(track.getString("id", ""));
        if (t == null) {
            return new long[] {0, C.TIME_END_OF_SOURCE};
        }
        final long start = Math.max(0, Math.round(t.optDouble("start", 0) * 1000));
        final long end = Math.round(t.optDouble("end", 0) * 1000);
        return new long[] {start, end > start + 1000 ? end : C.TIME_END_OF_SOURCE};
    }

    private static long clipStart(@Nullable final MediaItem item) {
        return item == null ? 0 : item.clippingConfiguration.startPositionMs;
    }

    // ================================================================ audio effects of the phone

    private boolean applyReverb() {
        try {
            if (reverbLevel <= 0f) {
                exo.setAuxEffectInfo(new AuxEffectInfo(AuxEffectInfo.NO_AUX_EFFECT_ID, 0f));
                if (reverb != null) {
                    reverb.release();
                    reverb = null;
                }
                return true;
            }
            if (reverb == null) {
                // Reverb is an auxiliary effect: it lives on the output mix (session 0) and the
                // player sends a share of its signal into it.
                reverb = new PresetReverb(1, 0);
                reverb.setPreset(PresetReverb.PRESET_LARGEHALL);
                reverb.setEnabled(true);
            }
            exo.setAuxEffectInfo(new AuxEffectInfo(reverb.getId(), reverbLevel));
            return true;
        } catch (final Throwable t) {
            Log.w(TAG, "reverb unavailable", t);
            reverb = null;
            return false;
        }
    }

    private boolean applyBass() {
        try {
            if (bassLevel <= 0f) {
                if (bassBoost != null) {
                    bassBoost.setEnabled(false);
                    bassBoost.release();
                    bassBoost = null;
                }
                return true;
            }
            if (bassBoost == null) {
                bassBoost = new BassBoost(0, exo.getAudioSessionId());
            }
            if (!bassBoost.getStrengthSupported()) {
                return false;
            }
            bassBoost.setStrength((short) Math.round(bassLevel * 1000));
            bassBoost.setEnabled(true);
            return true;
        } catch (final Throwable t) {
            Log.w(TAG, "bass boost unavailable", t);
            bassBoost = null;
            return false;
        }
    }

    private void releaseEffects() {
        try {
            if (reverb != null) {
                reverb.release();
            }
            if (bassBoost != null) {
                bassBoost.release();
            }
        } catch (final Throwable ignored) {
            // nothing to do
        }
        reverb = null;
        bassBoost = null;
    }

    // ================================================================ state for the UI

    public JSObject state(final boolean withQueue) {
        final JSObject s = new JSObject();
        s.put("index", index);
        s.put("length", queue.size());
        s.put("track", index >= 0 && index < queue.size() ? queue.get(index) : null);
        if (exo != null) {
            s.put("playing", resolving ? pendingPlay
                    : exo.getPlayWhenReady() && exo.getPlaybackState() != Player.STATE_ENDED);
            s.put("buffering", resolving || exo.getPlaybackState() == Player.STATE_BUFFERING);
            s.put("ended", exo.getPlaybackState() == Player.STATE_ENDED);
            final long d = exo.getDuration();
            final long skipped = clipStart(exo.getCurrentMediaItem());
            s.put("position", resolving ? 0L : Math.max(0L, exo.getCurrentPosition()) + skipped);
            s.put("duration", resolving || d == C.TIME_UNSET ? 0L : d + skipped);
            s.put("repeat", exo.getRepeatMode() == Player.REPEAT_MODE_ONE
                    ? "one" : (repeatAll ? "all" : "off"));
        }
        s.put("autoplay", autoplay);
        if (withQueue) {
            final JSArray arr = new JSArray();
            for (final JSObject t : queue) {
                arr.put(t);
            }
            s.put("queue", arr);
        }
        return s;
    }

    // ================================================================ internals

    private int clamp(final int i) {
        return Math.max(0, Math.min(queue.size() - 1, i));
    }

    /**
     * The index that plays after the current one. With {@code allowAutoplay}, an empty tail is
     * filled with a related song (YouTube's "up next"), which is appended to the queue.
     */
    private int nextIndex(final boolean allowAutoplay) {
        if (index + 1 < queue.size()) {
            return index + 1;
        }
        if (repeatAll && !queue.isEmpty()) {
            return 0;
        }
        if (allowAutoplay && autoplay && !currentRelated.isEmpty()) {
            final Set<String> seen = new HashSet<>();
            for (final JSObject t : queue) {
                seen.add(t.getString("id", ""));
                seen.add(nameOf(t));
            }
            for (final JSObject candidate : currentRelated) {
                final long dur = candidate.optLong("duration", 0);
                if (seen.contains(candidate.getString("id", "")) || seen.contains(nameOf(candidate)) || dur > 15 * 60) {
                    continue; // skip repeats and hour-long mixes
                }
                candidate.put("autoplay", true);
                queue.add(candidate);
                final JSObject data = new JSObject();
                data.put("track", candidate);
                emit("autoplay", data);
                return queue.size() - 1;
            }
        }
        return -1;
    }

    /** Another upload of a song that already played is still the same song. */
    private static String nameOf(final JSObject t) {
        return (t.getString("title", "") + "|" + t.getString("artist", "").split("[,&;]")[0]).toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}|]", "");
    }

    private void lineUpNext() {
        if (exo == null || index < 0 || resolving || hold) {
            return;
        }
        if (nextIndex(false) < 0 && findRelated()) {
            return; // it comes back here with the songs it found
        }
        final int n = nextIndex(true);
        if (n < 0) {
            return;
        }
        final int token = queueToken;
        final int cur = index;
        final JSObject track = queue.get(n);
        final String url = track.getString("url");
        io.execute(() -> {
            try {
                final Extractor.Resolved r = resolveSteadily(track, () -> token == queueToken);
                main.post(() -> {
                    if (token != queueToken || cur != index || exo == null
                            || exo.getMediaItemCount() == 0) {
                        return;
                    }
                    fill(track, r);
                    dropLinedUp();
                    exo.addMediaItem(buildItem(track, r, true));
                    lined = n;
                });
            } catch (final Exception e) {
                Log.w(TAG, "look-ahead resolve failed: " + url, e);
                // It gets another try when the current song ends.
            }
        });
    }

    /**
     * The last song in the queue is playing: asks for songs like it. Songs that autoplay added keep to the radio of
     * the song the person picked, so the music doesn't wander off.
     *
     * @return whether it is asking; {@link #lineUpNext} runs again when it knows
     */
    private boolean findRelated() {
        final JSObject track = queue.get(index);
        final String page = track.getString("playUrl", "");
        if (!autoplay || relatedFor == playToken || !(page.contains("youtu") || page.contains("soundcloud.com"))) {
            return false;
        }
        final int token = playToken;
        relatedFor = token;
        if (track.optBoolean("autoplay", false) && !radio.isEmpty()) {
            final List<JSObject> suggested = currentRelated;
            currentRelated = radio;
            if (hasUnplayed()) {
                return false;
            }
            currentRelated = suggested;
        }
        io.execute(() -> {
            List<JSObject> found = Collections.emptyList();
            try {
                found = Extractor.related(page);
            } catch (final Exception e) {
                Log.w(TAG, "no related songs: " + e.getMessage());
            }
            final List<JSObject> songs = found;
            main.post(() -> {
                if (token == playToken) {
                    if (!songs.isEmpty()) {
                        radio = new ArrayList<>(songs);
                        currentRelated = radio;
                    }
                    lineUpNext();
                }
            });
        });
        return true;
    }

    private boolean hasUnplayed() {
        final Set<String> played = new HashSet<>();
        for (final JSObject t : queue) {
            played.add(t.getString("id", ""));
            played.add(nameOf(t));
        }
        for (final JSObject t : radio) {
            if (!played.contains(t.getString("id", "")) && !played.contains(nameOf(t))) {
                return true;
            }
        }
        return false;
    }

    /** Restarts a song whose stream has been silent for a while; ExoPlayer would wait much longer. */
    private void watchForStall(final long now) {
        if (exo == null || resolving || !exo.getPlayWhenReady() || index < 0
                || exo.getPlaybackState() != Player.STATE_BUFFERING) {
            stalledAt = -1;
            return;
        }
        final long loaded = exo.getBufferedPosition();
        if (loaded != stalledAt) {
            stalledAt = loaded;
            stalledSince = now;
        } else if (now - stalledSince > 10_000) {
            stalledAt = -1;
            Log.w(TAG, "stream stopped sending");
            streamFailed(new IOException("The connection to YouTube is too slow right now"));
        }
    }

    private void streamFailed(final Exception error) {
        if (index < 0 || index >= queue.size()) {
            return;
        }
        final JSObject track = queue.get(index);
        if (retries < 2) {
            // Most often an expired or refused stream address: get a new one, another way.
            final int used = retries + 1;
            final long pos = exo != null ? exo.getCurrentPosition() : 0;
            final boolean play = exo == null || exo.getPlayWhenReady();
            Extractor.forget(track.getString("url"));
            final long start = exo != null ? clipStart(exo.getCurrentMediaItem()) : 0;
            if (error.getCause() instanceof ClippingMediaSource.IllegalClippingException) {
                track.put("noTrim", true);
            }
            playIndex(index, play, pos + start);
            retries = used; // playIndex resets it
            return;
        }
        if (exo != null) {
            exo.pause();
        }
        failed(track, error);
    }

    /** A refused address stays refused, so don't ask for it again: a new one is fetched instead. */
    private static final class QuickRefusal extends DefaultLoadErrorHandlingPolicy {
        @Override
        public long getRetryDelayMsFor(@NonNull final LoadErrorHandlingPolicy.LoadErrorInfo info) {
            if (info.exception instanceof HttpDataSource.InvalidResponseCodeException) {
                final int code = ((HttpDataSource.InvalidResponseCodeException) info.exception).responseCode;
                if (code == 403 || code == 404 || code == 410) {
                    return C.TIME_UNSET;
                }
            }
            return super.getRetryDelayMsFor(info);
        }
    }

    private void dropLinedUp() {
        lined = -1;
        if (exo != null && exo.getMediaItemCount() > 1) {
            final int cur = exo.getCurrentMediaItemIndex();
            if (cur == 0) {
                exo.removeMediaItems(1, exo.getMediaItemCount());
            }
        }
    }

    /** Fill in what the search result didn't have (duration, artwork) from the resolved stream. */
    private static void fill(final JSObject track, final Extractor.Resolved r) {
        if (TextUtils.isEmpty(track.getString("title"))) {
            track.put("title", r.title);
        }
        if (TextUtils.isEmpty(track.getString("artist"))) {
            track.put("artist", r.artist);
        }
        if (TextUtils.isEmpty(track.getString("thumb"))) {
            track.put("thumb", r.thumb);
        }
        if (!TextUtils.isEmpty(r.pageUrl)) {
            track.put("playUrl", r.pageUrl);
        }
        if (track.optLong("duration", 0) <= 0 && r.duration > 0) {
            track.put("duration", r.duration);
        }
    }

    private MediaItem buildItem(final JSObject track, final Extractor.Resolved r, final boolean trim) {
        final String saved = r.thumb != null && r.thumb.startsWith("file:") ? r.thumb : null;
        final String thumb = saved != null ? saved : track.getString("thumb", r.thumb);
        final MediaMetadata.Builder md = new MediaMetadata.Builder()
                .setTitle(track.getString("title", r.title))
                .setArtist(track.getString("artist", r.artist));
        if (!TextUtils.isEmpty(thumb)) {
            md.setArtworkUri(Uri.parse(thumb));
        }
        final MediaItem.Builder b = new MediaItem.Builder()
                .setUri(r.streamUrl)
                .setMediaId(track.getString("id", r.streamUrl))
                .setMediaMetadata(md.build());
        final long[] clip = clipFor(track);
        if (trim && (clip[0] > 0 || clip[1] != C.TIME_END_OF_SOURCE)) {
            b.setClippingConfiguration(new MediaItem.ClippingConfiguration.Builder()
                    .setStartPositionMs(clip[0]).setEndPositionMs(clip[1]).build());
        }
        if (r.hls) {
            b.setMimeType(MimeTypes.APPLICATION_M3U8);
        }
        return b.build();
    }

    private void failed(final JSObject track, final Exception e) {
        failuresInARow++;
        final JSObject data = new JSObject();
        data.put("message", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
        data.put("track", track);
        emit("error", data);
        final int n = nextIndex(false);
        if (failuresInARow < 5 && n >= 0 && n != index) {
            main.postDelayed(() -> playIndex(n, true, 0), 600);
        } else {
            emitState();
        }
    }

    /** The player moved onto the lined-up song: make it the current one. */
    private void advance() {
        if (exo == null || lined < 0 || exo.getCurrentMediaItemIndex() != 1) {
            return;
        }
        index = lined;
        lined = -1;
        retries = 0;
        stalledAt = -1;
        failuresInARow = 0;
        playToken++;
        queueToken++;
        exo.removeMediaItem(0);
        // The related list for the new song arrives with its (cached) resolution.
        final JSObject track = queue.get(index);
        final String url = track.getString("url");
        final int token = queueToken;
        io.execute(() -> {
            try {
                final Extractor.Resolved r = Extractor.resolveTrack(track, false);
                main.post(() -> {
                    if (token != queueToken) {
                        return;
                    }
                    currentRelated = new ArrayList<>(r.related);
                    lineUpNext();
                });
            } catch (final Exception ignored) {
                // no related songs; autoplay simply stops at the end
            }
        });
        emitTrack();
    }

    /** Time with the volume at 0 doesn't count as listening, as on desktop. */
    private boolean muted() {
        final AudioManager a = (AudioManager) getSystemService(AUDIO_SERVICE);
        return a != null && !a.isVolumeFixed() && a.getStreamVolume(AudioManager.STREAM_MUSIC) == 0;
    }

    private void tick() {
        final long now = SystemClock.elapsedRealtime();
        long listened = 0;
        if (exo != null && exo.isPlaying() && !muted()) {
            listened = Math.min(2000, now - lastTick);
        }
        lastTick = now;
        watchForStall(now);
        if (exo == null || exo.getMediaItemCount() == 0 || events == null) {
            return;
        }
        if (!exo.isPlaying() && exo.getPlaybackState() != Player.STATE_BUFFERING) {
            return;
        }
        final JSObject p = new JSObject();
        final long skipped = clipStart(exo.getCurrentMediaItem());
        p.put("position", Math.max(0L, exo.getCurrentPosition()) + skipped);
        final long d = exo.getDuration();
        p.put("duration", d == C.TIME_UNSET ? 0L : d + skipped);
        p.put("buffered", Math.max(0L, exo.getBufferedPosition()) + skipped);
        p.put("playing", exo.isPlaying());
        p.put("listened", listened);
        p.put("speed", exo.getPlaybackParameters().speed);
        p.put("id", index >= 0 && index < queue.size() ? queue.get(index).getString("id", "") : "");
        emit("progress", p);
    }

    private void emitTrack() {
        applyEffects();
        emit("track", state(false));
    }

    private void emitState() {
        emit("state", state(false));
    }

    private static void emit(final String name, final JSObject data) {
        final Events e = events;
        if (e != null) {
            try {
                e.emit(name, data);
            } catch (final Exception ignored) {
                // the UI may be gone; playback carries on
            }
        }
    }

    private final class PlayerEvents implements Player.Listener {
        @Override
        public void onMediaItemTransition(@Nullable final MediaItem item, final int reason) {
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
                    || reason == Player.MEDIA_ITEM_TRANSITION_REASON_SEEK) {
                main.post(PlaybackService.this::advance);
            }
        }

        @Override
        public void onPlaybackStateChanged(final int state) {
            if (state == Player.STATE_ENDED) {
                main.post(() -> {
                    if (exo == null || exo.getPlaybackState() != Player.STATE_ENDED) {
                        return;
                    }
                    final int n = hold ? -1 : nextIndex(true);
                    if (n >= 0) {
                        playIndex(n, true, 0); // the look-ahead wasn't ready in time
                    } else {
                        emitState();
                    }
                });
            } else {
                emitState();
            }
        }

        @Override
        public void onPlayWhenReadyChanged(final boolean playWhenReady, final int reason) {
            if (!playWhenReady) {
                endCrossfade(); // paused: the old song's tail stops too
            }
        }

        @Override
        public void onIsPlayingChanged(final boolean isPlaying) {
            emitState();
        }

        @Override
        public void onRepeatModeChanged(final int repeatMode) {
            emitState();
        }

        @Override
        public void onPlayerError(@NonNull final PlaybackException error) {
            Log.w(TAG, "playback error", error);
            main.post(() -> streamFailed(error));
        }
    }
}
