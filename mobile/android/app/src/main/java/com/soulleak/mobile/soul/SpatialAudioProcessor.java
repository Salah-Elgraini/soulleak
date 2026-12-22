package com.soulleak.mobile.soul;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.common.audio.BaseAudioProcessor;
import androidx.media3.common.util.UnstableApi;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * "8D audio": the song slowly orbits your head (about one turn every 10 seconds), like the desktop
 * app's HRTF panner. It pans a mono mix around with constant power, dips the level a little while
 * the sound is "behind" you, and blends that with the original stereo by {@link #setAmount}.
 * Best on headphones. At amount 0 it passes audio through untouched.
 */
@OptIn(markerClass = UnstableApi.class)
public final class SpatialAudioProcessor extends BaseAudioProcessor {

    private static final double ORBIT_HZ = 0.1;
    private static final double TWO_PI = Math.PI * 2;
    private static final double SQRT2 = Math.sqrt(2);

    private volatile float amount;
    private double phase;
    private int sampleRate = 44100;

    /** 0 = off, 1 = full orbit. Safe to call from any thread while playing. */
    public void setAmount(final float value) {
        amount = Math.max(0f, Math.min(1f, value));
    }

    public float getAmount() {
        return amount;
    }

    @Override
    protected AudioFormat onConfigure(final AudioFormat inputAudioFormat)
            throws AudioProcessor.UnhandledAudioFormatException {
        // Only 16-bit stereo is processed; anything else skips this stage entirely.
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT || inputAudioFormat.channelCount != 2) {
            return AudioFormat.NOT_SET;
        }
        sampleRate = inputAudioFormat.sampleRate;
        return inputAudioFormat;
    }

    @Override
    public void queueInput(final ByteBuffer input) {
        final int remaining = input.remaining();
        if (remaining == 0) {
            return;
        }
        final ByteBuffer in = input.slice().order(ByteOrder.nativeOrder());
        final ByteBuffer out = replaceOutputBuffer(remaining);
        final float a = amount;

        if (a <= 0f) {
            out.put(in);
        } else {
            final double step = TWO_PI * ORBIT_HZ / sampleRate;
            while (in.remaining() >= 4) {
                final short l = in.getShort();
                final short r = in.getShort();

                final double x = Math.sin(phase);  // left (-1) .. right (+1)
                final double z = Math.cos(phase);  // front (+1) .. behind (-1)
                phase += step;
                if (phase >= TWO_PI) {
                    phase -= TWO_PI;
                }

                final double angle = (x + 1) * Math.PI / 4; // constant-power pan
                final double depth = 1.0 - 0.14 * (1 - z) / 2; // a little quieter behind you
                final double gl = Math.cos(angle) * SQRT2 * depth;
                final double gr = Math.sin(angle) * SQRT2 * depth;
                final double mono = (l + r) * 0.5;

                out.putShort(clip(l * (1 - a) + mono * gl * a));
                out.putShort(clip(r * (1 - a) + mono * gr * a));
            }
            while (in.hasRemaining()) {
                out.put(in.get()); // a stray partial frame (never expected)
            }
        }
        input.position(input.limit());
        out.flip();
    }

    @Override
    protected void onReset() {
        phase = 0;
    }

    private static short clip(final double v) {
        if (v > Short.MAX_VALUE) {
            return Short.MAX_VALUE;
        }
        if (v < Short.MIN_VALUE) {
            return Short.MIN_VALUE;
        }
        return (short) Math.round(v);
    }
}
