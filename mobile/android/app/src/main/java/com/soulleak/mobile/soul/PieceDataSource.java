package com.soulleak.mobile.soul;

import android.net.Uri;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;

import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * Fetches {@link YtDirect} streams in 1.5 MB pieces, like the desktop app's proxy: YouTube refuses or slows
 * down these devices when they ask for a whole song at once. Everything else passes straight through.
 */
@OptIn(markerClass = UnstableApi.class)
final class PieceDataSource implements DataSource {

    private static final long PIECE = 1536 * 1024;

    private final DataSource source;
    private DataSpec spec;
    private boolean inPieces;
    private long next;
    private long end;
    private long left;

    PieceDataSource(final DataSource source) {
        this.source = source;
    }

    @Override
    public void addTransferListener(final TransferListener listener) {
        source.addTransferListener(listener);
    }

    @Override
    public long open(final DataSpec wanted) throws IOException {
        spec = wanted;
        final String host = wanted.uri.getHost();
        inPieces = false;
        if (host != null && host.endsWith("googlevideo.com")
                && YtDirect.userAgentFor(wanted.uri) != null) {
            final long total = totalLength(wanted.uri);
            if (total > 0 && wanted.position < total) {
                inPieces = true;
                next = wanted.position;
                end = wanted.length == C.LENGTH_UNSET ? total
                        : Math.min(total, wanted.position + wanted.length);
                openPiece();
                return end - wanted.position;
            }
        }
        return source.open(wanted);
    }

    private static long totalLength(final Uri uri) {
        try {
            return Long.parseLong(uri.getQueryParameter("clen"));
        } catch (final Exception e) {
            return 0;
        }
    }

    private void openPiece() throws IOException {
        left = Math.min(PIECE, end - next);
        source.open(spec.buildUpon().setPosition(next).setLength(left).build());
    }

    @Override
    public int read(final byte[] buffer, final int offset, final int length) throws IOException {
        if (!inPieces || length == 0) {
            return source.read(buffer, offset, length);
        }
        if (left == 0) {
            if (next >= end) {
                return C.RESULT_END_OF_INPUT;
            }
            source.close();
            openPiece();
        }
        final int n = source.read(buffer, offset, (int) Math.min(length, left));
        if (n == C.RESULT_END_OF_INPUT) {
            throw new IOException("The stream stopped early");
        }
        next += n;
        left -= n;
        return n;
    }

    @Override
    public Uri getUri() {
        return source.getUri();
    }

    @Override
    public Map<String, List<String>> getResponseHeaders() {
        return source.getResponseHeaders();
    }

    @Override
    public void close() throws IOException {
        inPieces = false;
        source.close();
    }
}
