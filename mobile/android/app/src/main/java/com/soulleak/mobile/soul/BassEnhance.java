package com.soulleak.mobile.soul;

/**
 * The desktop app's Bass Enhance (its _buildBassEnhance in audio.js), with the same filters and amounts: a deep shelf,
 * kick punch and low-mid cleanup, plus a little saturated bass mixed in so it is heard on small speakers too.
 */
final class BassEnhance {

    private static final int CUT = 0;      // rumble below 28 Hz
    private static final int PUNCH = 1;
    private static final int SHELF = 2;
    private static final int MUD = 3;
    private static final int WARM_LOW = 4; // the saturated path: low-pass, tanh, high-pass, low-pass
    private static final int WARM_CUT = 5;
    private static final int WARM_TOP = 6;
    private static final int COUNT = 7;
    private static final double DRIVE = 2.2;

    private final double[][] coef = new double[COUNT][5];
    private final double[][][] state = new double[2][COUNT][2];
    private double trim = 1;
    private double warmth;
    private double mix;
    private double target;
    private double step = 1;

    /** @param amount 0..1; turning it on or off fades over 60 ms so it doesn't click */
    void design(final double amount, final int rate) {
        target = amount > 0 ? 1 : 0;
        step = 1 / (0.06 * rate);
        if (amount <= 0) {
            return; // keeps its sound while it fades out
        }
        trim = Math.pow(10, -3 * amount / 20);
        warmth = 0.26 * amount;
        pass(CUT, 28, 0.707, true, rate);
        peak(PUNCH, 58, 1, 4.5 * amount, rate);
        shelf(SHELF, 90, 11 * amount, rate);
        peak(MUD, 260, 1.2, -2.5 * amount, rate);
        pass(WARM_LOW, 130, 0.707, false, rate);
        pass(WARM_CUT, 45, 0.707, true, rate);
        pass(WARM_TOP, 280, 0.707, false, rate);
    }

    /** Whether it still changes the sound. */
    boolean on() {
        return target > 0 || mix > 0;
    }

    void reset() {
        mix = target;
        clear();
    }

    /** Call once per frame, before the channels. */
    void advance() {
        if (mix != target) {
            mix = target > mix ? Math.min(target, mix + step) : Math.max(target, mix - step);
            if (mix == 0) {
                clear();
            }
        }
    }

    double process(final int ch, final double x) {
        final double in = x * trim;
        final double clean = run(ch, MUD, run(ch, SHELF, run(ch, PUNCH, run(ch, CUT, in))));
        // Web Audio clamps a WaveShaper's input to -1..1
        final double driven = Math.max(-1, Math.min(1, 3 * run(ch, WARM_LOW, in)));
        final double warm = run(ch, WARM_TOP, run(ch, WARM_CUT, Math.tanh(DRIVE * driven) / Math.tanh(DRIVE)));
        return x * (1 - mix) + (clean + warm * warmth) * mix;
    }

    private void clear() {
        for (final double[][] ch : state) {
            for (final double[] s : ch) {
                s[0] = 0;
                s[1] = 0;
            }
        }
    }

    private double run(final int ch, final int s, final double x) {
        final double[] c = coef[s];
        final double[] z = state[ch][s];
        final double y = c[0] * x + z[0];
        z[0] = c[1] * x - c[3] * y + z[1];
        z[1] = c[2] * x - c[4] * y;
        return y;
    }

    private void set(final int s, final double b0, final double b1, final double b2,
                     final double a0, final double a1, final double a2) {
        coef[s] = new double[] {b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0};
    }

    // Web Audio's BiquadFilterNode formulas. For low-pass and high-pass, its Q is in decibels.
    private void pass(final int s, final double freq, final double q, final boolean high, final int rate) {
        final double w = 2 * Math.PI * freq / rate;
        final double cos = Math.cos(w);
        final double alpha = Math.sin(w) / (2 * Math.pow(10, q / 20));
        final double edge = high ? (1 + cos) / 2 : (1 - cos) / 2;
        set(s, edge, high ? -(1 + cos) : 1 - cos, edge, 1 + alpha, -2 * cos, 1 - alpha);
    }

    private void peak(final int s, final double freq, final double q, final double db, final int rate) {
        final double w = 2 * Math.PI * freq / rate;
        final double a = Math.pow(10, db / 40);
        final double alpha = Math.sin(w) / (2 * q);
        set(s, 1 + alpha * a, -2 * Math.cos(w), 1 - alpha * a, 1 + alpha / a, -2 * Math.cos(w), 1 - alpha / a);
    }

    private void shelf(final int s, final double freq, final double db, final int rate) {
        final double w = 2 * Math.PI * freq / rate;
        final double cos = Math.cos(w);
        final double a = Math.pow(10, db / 40);
        final double sq = 2 * Math.sqrt(a) * Math.sin(w) / 2 * Math.sqrt(2);
        set(s, a * ((a + 1) - (a - 1) * cos + sq), 2 * a * ((a - 1) - (a + 1) * cos), a * ((a + 1) - (a - 1) * cos - sq),
                (a + 1) + (a - 1) * cos + sq, -2 * ((a - 1) + (a + 1) * cos), (a + 1) + (a - 1) * cos - sq);
    }
}
