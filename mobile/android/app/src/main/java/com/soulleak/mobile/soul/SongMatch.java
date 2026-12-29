package com.soulleak.mobile.soul;

import java.text.Normalizer;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Decides whether an upload is the wanted song, with the same rules and numbers as the desktop app
 * (scoreImportedCandidate and scNotPlainSong in its server.js), so both apps settle on the same uploads.
 */
final class SongMatch {

    /** Below this it is a different song. */
    static final int MIN = 55;
    /** Enough for SoundCloud results, which also have to pass {@link #notPlain}. */
    static final int MIN_SOUNDCLOUD = 20;

    // Android's \b knows Unicode and desktop's doesn't: spelled out, so both read the same.
    private static final String B = "(?:(?<![A-Za-z0-9_])(?=[A-Za-z0-9_])|(?<=[A-Za-z0-9_])(?![A-Za-z0-9_]))";
    private static final Pattern OTHER_ARTISTS = Pattern.compile("[,;&/]|" + B + "feat\\.?|" + B + "ft\\.?", Pattern.CASE_INSENSITIVE);
    private static final Pattern FIRST_ARTIST = Pattern.compile("[,;&/]|" + B + "feat\\.?|" + B + "ft\\.?|" + B + "x" + B, Pattern.CASE_INSENSITIVE);
    private static final Pattern VERSION = Pattern.compile(B + "(acoustic|unplugged|stripped|piano version|orchestral|acapella"
            + "|a cappella|demo|reprise|rmx|blend|flip|lofi|lo fi|tv size|sped|slowed)" + B);
    private static final Pattern LONG_ONE = Pattern.compile(B + "(mix|set|medley|megamix|album|hour|suite)" + B);
    private static final Pattern GUESTS = Pattern.compile("[(\\[]\\s*(?:feat|ft|featuring|with|prod)" + B + "[^)\\]]*[)\\]]", Pattern.CASE_INSENSITIVE);
    private static final Pattern ARTIST_FIRST = Pattern.compile("^(.+?)\\s[-–]\\s(.+)$");
    private static final String[] MODIFIERS = {"slowed", "reverb", "sped up", "speed up", "nightcore", "hardstyle", "remix",
            "bootleg", "mashup", "8d", "karaoke", "instrumental", "cover", "live", "tribute", "bass boosted", "phonk remix", "edit"};
    private static final Set<String> HARMLESS = new HashSet<>(Arrays.asList("official", "audio", "video", "music", "lyrics",
            "lyric", "visualizer", "explicit", "clean", "original", "version", "remastered", "remaster", "single", "hq", "hd",
            "mp3", "free", "download", "the", "and", "x"));

    private SongMatch() { }

    static double score(final String title, final String artist, final double seconds,
                        final String foundTitle, final String foundArtist, final double foundSeconds) {
        final double plain = once(title, artist, seconds, foundTitle, foundArtist, foundSeconds);
        // Labels put the real artist in the title, so "Artist - Song" titles are also tried that way round.
        final Matcher m = ARTIST_FIRST.matcher(title);
        return m.find() ? Math.max(plain, once(m.group(2), m.group(1), seconds, foundTitle, foundArtist, foundSeconds)) : plain;
    }

    private static double once(final String title, final String artist, final double want,
                               final String foundTitle, final String foundArtist, final double got) {
        final String t = norm(title);
        final String c = norm(foundTitle);
        if (t.isEmpty() || c.isEmpty()) {
            return -999;
        }
        final String first = first(OTHER_ARTISTS, artist);
        final String a = norm(first.isEmpty() ? artist : first);
        final String ca = norm(foundArtist);
        final String full = ca + " " + c;
        if (want > 30 && got > want * 2) {
            return -500; // a loop or a mix ("... 1 hour"), even with the right title and artist
        }
        double score = 0;
        if (c.equals(t)) {
            score += 55;
        } else if (c.contains(t) || t.contains(c)) {
            score += 35;
        } else {
            int words = 0;
            int hits = 0;
            for (final String w : t.split(" ")) {
                if (w.length() > 1) {
                    words++;
                    if (c.contains(w)) {
                        hits++;
                    }
                }
            }
            if (words > 0) {
                final double ratio = (double) hits / words;
                if (ratio < 0.45) {
                    return -500;
                }
                score += ratio * 28;
            }
        }
        if (!a.isEmpty() && !a.equals("unknown artist")) {
            score += ca.contains(a) || a.contains(ca) ? 45 : full.contains(a) ? 32 : -35;
        }
        final String wantArtist = norm(artist);
        for (final String mod : MODIFIERS) {
            if (full.contains(mod)) {
                score += t.contains(mod) || wantArtist.contains(mod) ? 22 : -95;
            }
        }
        final Set<String> wanted = versions(t + " " + wantArtist);
        for (final String v : versions(full)) {
            if (!wanted.contains(v)) {
                score -= 95;
            }
        }
        if (want > 30 && got > 30) {
            final double diff = Math.abs(want - got);
            score += diff <= 3 ? 35 : diff <= 8 ? 20 : diff <= 15 ? 8 : diff > 45 ? -35 : 0;
        }
        if (want > 45 && got > 0 && got < 35) {
            return -500; // a preview
        }
        if (!(want > 30) && got > 480 && !LONG_ONE.matcher(t).find()) {
            score -= 60; // an interview or a compilation
        }
        return score;
    }

    /**
     * SoundCloud is full of covers and edits titled like the original, so an upload there must be the plain song.
     *
     * @return why it isn't, or "" if it is
     */
    static String notPlain(final String title, final String artist, final double want, final String foundTitle,
                           final String uploader, final String publisher, final double got) {
        if (want > 30 && got > 0 && Math.abs(got - want) > 3) {
            return "length";
        }
        final Set<String> allowed = new HashSet<>(HARMLESS);
        for (final String s : new String[] {title, artist, uploader, publisher}) {
            allowed.addAll(Arrays.asList(norm(s).split(" ")));
        }
        for (final String w : norm(GUESTS.matcher(foundTitle).replaceAll(" ")).split(" ")) {
            if (!w.isEmpty() && !allowed.contains(w) && !allowed.contains(w.replaceFirst("[0-9]+$", ""))) {
                return "extra words";
            }
        }
        final String by = compact(first(FIRST_ARTIST, artist));
        if (by.length() >= 2) {
            if (!compact(uploader).contains(by) && !compact(publisher).contains(by) && !compact(foundTitle).contains(by)) {
                return "artist";
            }
            if (!(want > 30) && !compact(uploader).contains(by)) {
                return "no length to check";
            }
        }
        return "";
    }

    /** What to type in a search box for this song. */
    static String query(final String artist, final String title) {
        final String a = first(OTHER_ARTISTS, artist.replaceFirst("(?i)\\s*-\\s*Topic$", "").replaceFirst("(?i)" + B + "VEVO$", ""));
        final String t = title.replaceAll("(?i)\\s*[(\\[]\\s*(?:feat\\.?|ft\\.?|prod\\.?|featuring)[^)]*[)\\]]", "")
                .replaceAll("(?i)\\s*[(\\[]\\s*(?:official\\s*(?:music\\s*)?(?:video|audio|lyric\\s*video|visualizer)"
                        + "|lyrics?\\s*video|lyrics?|visualizer|hd|hq|4k|mv|clip)\\s*[)\\]]", "");
        return (tidy(a) + " " + tidy(t)).trim();
    }

    private static String first(final Pattern split, final String s) {
        final Matcher m = split.matcher(s);
        return m.find() ? s.substring(0, m.start()) : s;
    }

    private static Set<String> versions(final String s) {
        final Set<String> out = new LinkedHashSet<>();
        final Matcher m = VERSION.matcher(s);
        while (m.find()) {
            out.add(m.group());
        }
        return out;
    }

    private static String norm(final String s) {
        return tidy(Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT));
    }

    private static String compact(final String s) {
        return norm(s).replace(" ", "");
    }

    private static String tidy(final String s) {
        return s.replaceAll("[^\\p{L}\\p{N}\\s]", " ").replaceAll("\\s+", " ").trim();
    }
}
