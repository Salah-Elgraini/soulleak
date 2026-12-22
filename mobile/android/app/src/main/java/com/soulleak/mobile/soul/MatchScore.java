package com.soulleak.mobile.soul;

import java.text.Normalizer;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/** How well a YouTube result matches a wanted song: 0 is perfect, higher is worse. */
final class MatchScore {

    /** At or below this, it is the same recording for all practical purposes. */
    static final double GOOD = 25;

    /** Versions that shouldn't stand in for one another unless the wanted song says so too. */
    private static final Set<String> VERSIONS = new HashSet<>(Arrays.asList("remix", "live", "cover",
            "karaoke", "instrumental", "slowed", "nightcore", "sped", "acoustic", "8d", "reverb"));

    private MatchScore() { }

    /** @param rank position in YouTube's own results, used to break ties */
    static double score(final String wanted, final long wantedSeconds, final String found,
                        final long foundSeconds, final int rank) {
        final Set<String> want = words(wanted);
        final Set<String> have = words(found);
        int missing = 0;
        for (final String w : want) {
            if (!have.contains(w)) {
                missing++;
            }
        }
        double score = want.isEmpty() ? 0 : 50.0 * missing / want.size();
        for (final String v : VERSIONS) {
            if (have.contains(v) != want.contains(v)) {
                score += 15;
            }
        }
        if (wantedSeconds > 0 && foundSeconds > 0) {
            score += Math.min(60, Math.abs(foundSeconds - wantedSeconds));
        }
        return score + rank * 0.5;
    }

    private static Set<String> words(final String s) {
        final String plain = Normalizer.normalize(s == null ? "" : s, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
        final Set<String> out = new HashSet<>(Arrays.asList(plain.split("[^\\p{L}\\p{N}]+")));
        out.remove("");
        out.removeAll(Arrays.asList("feat", "ft", "with", "the", "and", "a"));
        return out;
    }
}
