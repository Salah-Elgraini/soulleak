package com.soulleak.mobile.soul;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reads the public key SoundCloud's own website uses, from the website's scripts. The desktop app does the same. */
final class SoundCloudKey {

    private static final Pattern SCRIPT = Pattern.compile("src=\"(https://a-v2\\.sndcdn\\.com/assets/[^\"]+\\.js)\"");
    private static final Pattern KEY = Pattern.compile("client_id\\s*[:=]\\s*[\"']([a-zA-Z0-9]{32})[\"']"
            + "|[?&]client_id=([a-zA-Z0-9]{32})(?![A-Za-z0-9_])");

    private SoundCloudKey() { }

    static String find(final SoundCloudSong.Get http) throws IOException {
        final Matcher m = SCRIPT.matcher(http.get("https://soundcloud.com/").text);
        final List<String> scripts = new ArrayList<>();
        while (m.find()) {
            scripts.add(m.group(1));
        }
        for (int i = scripts.size() - 1; i >= Math.max(0, scripts.size() - 6); i--) {
            final Matcher k = KEY.matcher(http.get(scripts.get(i)).text);
            if (k.find()) {
                return k.group(1) != null ? k.group(1) : k.group(2);
            }
        }
        return null;
    }
}
