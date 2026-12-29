package com.soulleak.mobile.soul;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * The desktop app's Web Audio effects, for ExoPlayer: a 3-band and a 10-band equalizer (same filter types,
 * frequencies and Q), distortion (same curve and mix), echo (300 ms, 35% feedback) and Bass Enhance, then a limiter
 * so boosts don't crackle. It also measures loudness for the beat wave. With everything at zero the audio
 * passes through untouched.
 */
@OptIn(markerClass = UnstableApi.class)
public final class FxAudioProcessor extends BaseAudioProcessor {

    private static final double[] BANDS = {32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};
    private static final int STAGES = 3 + BANDS.length;
    private static final double ECHO_SECONDS = 0.3;
    private static final double ECHO_FEEDBACK = 0.35;
    private static final int LEVEL_FRAMES = 1024;
    private static final int LEVEL_HISTORY = 64;
    /** Audio leaves the speaker roughly this long after it is processed here (the output buffer). */
    private static final double OUTPUT_LAG_SECONDS = 0.35;

    private static final class Params {
        final double[] gains = new double[STAGES]; // dB: low, mid, high, then the ten bands
        double echo;       // 0..1
        double distortion; // 0..100, as on desktop
        double bass;       // 0..1, Bass Enhance
        boolean eqOn;
    }

    private volatile Params params = new Params();
    private Params applied;

    private int sampleRate = 44100;
    private int channels = 2;

    // biquad coefficients and per-channel state
    private final boolean[] active = new boolean[STAGES];
    private final double[][] coef = new double[STAGES][5];
    private final double[][][] state = new double[2][STAGES][2];

    private double[] echoLine = new double[0];
    private int echoPos;
    private boolean echoDirty;
    private double limiterGain = 1;
    private final BassEnhance bass = new BassEnhance();

    // levels
    private final float[][] levels = new float[LEVEL_HISTORY][3];
    private volatile int levelCount;
    private double lowState;
    private double highState;
    private double sumLow;
    private double sumMid;
    private double sumHigh;
    private int levelFrames;

    /**
     * @param eq3  low/mid/high gain in dB (-12..12), or null
     * @param eq10 ten band gains in dB (-12..12), or null
     */
    public void setParams(final double[] eq3, final double[] eq10, final double echo,
                          final double distortion, final double bassEnhance) {
        final Params p = new Params();
        for (int i = 0; i < 3; i++) {
            p.gains[i] = eq3 != null && i < eq3.length ? clampDb(eq3[i]) : 0;
        }
        for (int i = 0; i < BANDS.length; i++) {
            p.gains[3 + i] = eq10 != null && i < eq10.length ? clampDb(eq10[i]) : 0;
        }
        for (final double g : p.gains) {
            p.eqOn |= Math.abs(g) > 0.01;
        }
        p.echo = Math.max(0, Math.min(1, echo));
        p.distortion = Math.max(0, Math.min(1, distortion)) * 100;
        p.bass = bassEnhance > 0 ? Math.min(1, bassEnhance) : 0;
        params = p;
    }

    public void copyParams(final FxAudioProcessor other) {
        params = other.params;
    }

    private static double clampDb(final double v) {
        return Double.isNaN(v) ? 0 : Math.max(-12, Math.min(12, v));
    }

    /** Bass, mid and treble loudness (0..1) of what is coming out of the speaker about now. */
    public float[] currentLevels() {
        final int behind = (int) (OUTPUT_LAG_SECONDS * sampleRate / LEVEL_FRAMES);
        final int at = levelCount - 1 - behind;
        return at < 0 ? new float[3] : levels[at % LEVEL_HISTORY].clone();
    }

    @Override
    protected AudioFormat onConfigure(final AudioFormat in)
            throws AudioProcessor.UnhandledAudioFormatException {
        if (in.encoding != C.ENCODING_PCM_16BIT || in.channelCount < 1 || in.channelCount > 2) {
            return AudioFormat.NOT_SET;
        }
        return in;
    }

    @Override
    protected void onFlush() {
        // The pending format becomes current here, so per-format state is rebuilt here too.
        if (inputAudioFormat.sampleRate > 0) {
            sampleRate = inputAudioFormat.sampleRate;
            channels = inputAudioFormat.channelCount;
        }
        applied = params;
        design(applied);
        bass.reset();
        for (final double[][] ch : state) {
            for (final double[] s : ch) {
                s[0] = 0;
                s[1] = 0;
            }
        }
        final int need = (int) (ECHO_SECONDS * sampleRate) * channels;
        if (echoLine.length != need) {
            echoLine = new double[need];
        } else {
            java.util.Arrays.fill(echoLine, 0);
        }
        echoPos = 0;
        echoDirty = false;
        limiterGain = 1;
        levelCount = 0;
        levelFrames = 0;
        sumLow = 0;
        sumMid = 0;
        sumHigh = 0;
    }

    @Override
    public void queueInput(final ByteBuffer input) {
        final int remaining = input.remaining();
        if (remaining == 0) {
            return;
        }
        final ByteBuffer in = input.slice().order(ByteOrder.nativeOrder());
        final ByteBuffer out = replaceOutputBuffer(remaining);
        final Params p = params;
        if (p != applied) {
            design(p);
            applied = p;
        }
        final boolean lift = bass.on();
        final boolean process = p.eqOn || p.echo > 0 || p.distortion > 0 || lift;
        if (!process && echoDirty) {
            java.util.Arrays.fill(echoLine, 0);
            echoDirty = false;
        }

        final double k = p.distortion * 2.5;
        final double distGain = p.distortion / 100 * 0.75;
        final double dryGain = 1 - p.distortion / 100 * 0.4;
        final double release = 1.0 / (0.1 * sampleRate);
        final double lowA = 1 - Math.exp(-2 * Math.PI * 150 / sampleRate);
        final double highA = 1 - Math.exp(-2 * Math.PI * 2500 / sampleRate);
        final double[] frame = new double[2];

        while (in.remaining() >= 2 * channels) {
            double peak = 0;
            if (lift) {
                bass.advance();
            }
            for (int ch = 0; ch < channels; ch++) {
                final short raw = in.getShort();
                double v = raw / 32768.0;
                if (process) {
                    if (p.eqOn) {
                        v = filter(ch, v);
                    }
                    final double bus = v;
                    v = bus * dryGain;
                    if (p.distortion > 0) {
                        // Web Audio clamps a WaveShaper's input to -1..1
                        final double x = Math.max(-1, Math.min(1, bus));
                        v += (3 + k) * x * 20 * (Math.PI / 180) / (Math.PI + k * Math.abs(x)) * distGain;
                    }
                    if (p.echo > 0 && echoLine.length > 0) {
                        final double delayed = echoLine[echoPos];
                        echoLine[echoPos] = bus + delayed * ECHO_FEEDBACK;
                        v += delayed * p.echo;
                        echoPos = (echoPos + 1) % echoLine.length;
                        echoDirty = true;
                    }
                    if (lift) {
                        v = bass.process(ch, v);
                    }
                }
                frame[ch] = v;
                peak = Math.max(peak, Math.abs(v));
            }
            if (process) {
                final double wanted = peak > 0.89 ? 0.89 / peak : 1;
                limiterGain = wanted < limiterGain ? wanted
                        : Math.min(wanted, limiterGain + release);
            } else {
                limiterGain = 1;
            }
            double mono = 0;
            for (int ch = 0; ch < channels; ch++) {
                final double v = frame[ch] * limiterGain;
                mono += v;
                out.putShort((short) Math.max(-32768, Math.min(32767, Math.round(v * 32768.0))));
            }
            measure(mono / channels, lowA, highA);
        }
        while (in.hasRemaining()) {
            out.put(in.get());
        }
        input.position(input.limit());
        out.flip();
    }

    private double filter(final int ch, final double x0) {
        double x = x0;
        for (int s = 0; s < STAGES; s++) {
            if (!active[s]) {
                continue;
            }
            final double[] c = coef[s];
            final double[] z = state[ch][s];
            final double y = c[0] * x + z[0];
            z[0] = c[1] * x - c[3] * y + z[1];
            z[1] = c[2] * x - c[4] * y;
            x = y;
        }
        return x;
    }

    private void measure(final double v, final double lowA, final double highA) {
        lowState += (v - lowState) * lowA;
        highState += (v - highState) * highA;
        final double low = lowState;
        final double high = v - highState;
        final double mid = highState - lowState;
        sumLow += low * low;
        sumMid += mid * mid;
        sumHigh += high * high;
        if (++levelFrames >= LEVEL_FRAMES) {
            final float[] slot = levels[levelCount % LEVEL_HISTORY];
            slot[0] = level(sumLow, 3.2);
            slot[1] = level(sumMid, 3.6);
            slot[2] = level(sumHigh, 6);
            levelCount++;
            levelFrames = 0;
            sumLow = 0;
            sumMid = 0;
            sumHigh = 0;
        }
    }

    private static float level(final double sum, final double scale) {
        return (float) Math.min(1, Math.sqrt(sum / LEVEL_FRAMES) * scale);
    }

    // RBJ cookbook filters, which is what Web Audio's BiquadFilterNode uses.
    private void design(final Params p) {
        bass.design(p.bass, sampleRate);
        for (int s = 0; s < STAGES; s++) {
            final double gain = p.gains[s];
            final boolean on = Math.abs(gain) > 0.01;
            if (on && !active[s]) {
                for (final double[][] ch : state) {
                    ch[s][0] = 0;
                    ch[s][1] = 0;
                }
            }
            final double freq = s == 0 ? 200 : s == 1 ? 1000 : s == 2 ? 4000 : BANDS[s - 3];
            active[s] = on && freq < sampleRate * 0.49;
            if (!active[s]) {
                continue;
            }
            final double a = Math.pow(10, gain / 40);
            final double w = 2 * Math.PI * freq / sampleRate;
            final double cos = Math.cos(w);
            final double sin = Math.sin(w);
            final double b0;
            final double b1;
            final double b2;
            final double a0;
            final double a1;
            final double a2;
            if (s == 0 || s == 2) {
                final double alpha = sin / 2 * Math.sqrt(2); // shelf slope 1
                final double sq = 2 * Math.sqrt(a) * alpha;
                final double d = s == 0 ? 1 : -1; // the high shelf mirrors the low shelf
                b0 = a * ((a + 1) - d * (a - 1) * cos + sq);
                b1 = d * 2 * a * ((a - 1) - d * (a + 1) * cos);
                b2 = a * ((a + 1) - d * (a - 1) * cos - sq);
                a0 = (a + 1) + d * (a - 1) * cos + sq;
                a1 = -d * 2 * ((a - 1) + d * (a + 1) * cos);
                a2 = (a + 1) + d * (a - 1) * cos - sq;
            } else {
                final double alpha = sin / (2 * (s == 1 ? 0.9 : 1.1));
                b0 = 1 + alpha * a;
                b1 = -2 * cos;
                b2 = 1 - alpha * a;
                a0 = 1 + alpha / a;
                a1 = -2 * cos;
                a2 = 1 - alpha / a;
            }
            final double[] c = coef[s];
            c[0] = b0 / a0;
            c[1] = b1 / a0;
            c[2] = b2 / a0;
            c[3] = a1 / a0;
            c[4] = a2 / a0;
        }
    }
}
