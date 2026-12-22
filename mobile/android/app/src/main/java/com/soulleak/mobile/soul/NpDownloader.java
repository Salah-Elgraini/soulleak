package com.soulleak.mobile.soul;

import androidx.annotation.NonNull;

import org.schabi.newpipe.extractor.downloader.Downloader;
import org.schabi.newpipe.extractor.downloader.Request;
import org.schabi.newpipe.extractor.downloader.Response;
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.RequestBody;
import okhttp3.ResponseBody;

/**
 * The HTTP layer NewPipeExtractor uses for every page, API call and search request.
 * Modelled on NewPipe's own DownloaderImpl (OkHttp, desktop Firefox user agent).
 */
public final class NpDownloader extends Downloader {

    public static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:153.0) Gecko/20100101 Firefox/153.0";

    private static NpDownloader instance;

    private final OkHttpClient client;

    private NpDownloader() {
        client = new OkHttpClient.Builder()
                .connectTimeout(8, TimeUnit.SECONDS)
                .readTimeout(15, TimeUnit.SECONDS)
                .build();
    }

    public static synchronized NpDownloader get() {
        if (instance == null) {
            instance = new NpDownloader();
        }
        return instance;
    }

    public OkHttpClient client() {
        return client;
    }

    @Override
    public Response execute(@NonNull final Request request) throws IOException, ReCaptchaException {
        final String httpMethod = request.httpMethod();
        final String url = request.url();
        final Map<String, List<String>> headers = request.headers();
        final byte[] dataToSend = request.dataToSend();

        RequestBody body = null;
        if (dataToSend != null) {
            body = RequestBody.create(dataToSend);
        }

        final okhttp3.Request.Builder builder = new okhttp3.Request.Builder()
                .method(httpMethod, body)
                .url(url)
                .addHeader("User-Agent", USER_AGENT);

        if (headers != null) {
            for (final Map.Entry<String, List<String>> e : headers.entrySet()) {
                builder.removeHeader(e.getKey());
                for (final String value : e.getValue()) {
                    builder.addHeader(e.getKey(), value);
                }
            }
        }

        try (okhttp3.Response response = client.newCall(builder.build()).execute()) {
            if (response.code() == 429) {
                throw new ReCaptchaException("reCaptcha challenge requested", url);
            }
            String responseBody = null;
            final ResponseBody rb = response.body();
            if (rb != null) {
                responseBody = rb.string();
            }
            return new Response(response.code(), response.message(),
                    response.headers().toMultimap(), responseBody,
                    response.request().url().toString());
        }
    }
}
