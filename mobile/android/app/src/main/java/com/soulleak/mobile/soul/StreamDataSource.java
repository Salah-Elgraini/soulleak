package com.soulleak.mobile.soul;

import android.content.Context;
import android.net.Uri;

import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;

import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

/**
 * HTTP for audio playback. YouTube's googlevideo servers expect the same request shape NewPipe sends
 * (POST with a tiny body, a request counter, matching user agent and origin headers); everything else
 * (SoundCloud HLS, thumbnails) goes through untouched.
 */
@OptIn(markerClass = UnstableApi.class)
public final class StreamDataSource {

    private static final String YOUTUBE_BASE_URL = "https://www.youtube.com";
    private static final byte[] POST_BODY = new byte[] {0x78, 0};
    private static final AtomicLong REQUEST_NUMBER = new AtomicLong(0);

    private StreamDataSource() { }

    /** For playback: streams, plus files on the phone (downloads and local music). */
    public static DataSource.Factory factory(final Context context) {
        return new DefaultDataSource.Factory(context, http());
    }

    /** Network streams only. */
    public static DataSource.Factory http() {
        final DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                .setDefaultRequestProperties(
                        Collections.singletonMap("User-Agent", NpDownloader.USER_AGENT))
                .setAllowCrossProtocolRedirects(true)
                .setKeepPostFor302Redirects(true)
                .setConnectTimeoutMs(8_000)
                .setReadTimeoutMs(12_000);
        final DataSource.Factory adapted = new ResolvingDataSource.Factory(http, StreamDataSource::adapt);
        return () -> new PieceDataSource(adapted.createDataSource());
    }

    static DataSpec adapt(final DataSpec spec) {
        final Uri uri = spec.uri;
        final String host = uri.getHost();
        final String path = uri.getPath();
        if (host == null || path == null || !host.endsWith("googlevideo.com")
                || !path.startsWith("/videoplayback")) {
            return spec;
        }

        final String direct = YtDirect.userAgentFor(uri);
        if (direct != null) {
            final Map<String, String> own = new HashMap<>(spec.httpRequestHeaders);
            own.put("User-Agent", direct);
            return spec.withRequestHeaders(own);
        }

        String url = uri.toString();
        if (!url.contains("&rn=")) {
            url += (url.contains("?") ? "&rn=" : "?rn=") + REQUEST_NUMBER.getAndIncrement();
        }

        final Map<String, String> headers = new HashMap<>(spec.httpRequestHeaders);
        if (YoutubeParsingHelper.isWebStreamingUrl(url)) {
            headers.put("Origin", YOUTUBE_BASE_URL);
            headers.put("Referer", YOUTUBE_BASE_URL);
            headers.put("Sec-Fetch-Dest", "empty");
            headers.put("Sec-Fetch-Mode", "cors");
            headers.put("Sec-Fetch-Site", "cross-site");
        }
        headers.put("User-Agent", YoutubeParsingHelper.isVisionOsStreamingUrl(url)
                ? YoutubeParsingHelper.getVisionOsUserAgent(null)
                : NpDownloader.USER_AGENT);
        headers.put("TE", "trailers");

        return spec.buildUpon()
                .setUri(Uri.parse(url))
                .setHttpMethod(DataSpec.HTTP_METHOD_POST)
                .setHttpBody(POST_BODY)
                .setHttpRequestHeaders(headers)
                .build();
    }
}
