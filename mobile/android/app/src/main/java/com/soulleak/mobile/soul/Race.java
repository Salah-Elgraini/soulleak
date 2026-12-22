package com.soulleak.mobile.soul;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * Tries several ways to get the same thing and returns the first that works. The next way starts as soon
 * as one fails, or when nothing has answered for a moment, so one slow way doesn't hold up the rest.
 */
final class Race {

    private static final ExecutorService POOL = Executors.newCachedThreadPool(r -> {
        final Thread t = new Thread(r, "soul-race");
        t.setDaemon(true);
        return t;
    });

    private Race() { }

    private static final class Outcome<T> {
        T value;
        Exception error;
    }

    /** @param errors receives why each way failed, in the order they failed */
    static <T> T first(final List<Callable<T>> ways, final long headStartMs, final long limitMs,
                       final List<Exception> errors) throws Exception {
        final LinkedBlockingQueue<Outcome<T>> done = new LinkedBlockingQueue<>();
        final long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(limitMs);
        int started = 0;
        int running = 0;
        while (true) {
            if (started < ways.size()) {
                final Callable<T> way = ways.get(started++);
                running++;
                POOL.execute(() -> {
                    final Outcome<T> o = new Outcome<>();
                    try {
                        o.value = way.call();
                        if (o.value == null) {
                            o.error = new Exception("nothing found");
                        }
                    } catch (final Exception e) {
                        o.error = e;
                    } catch (final Throwable t) {
                        o.error = new Exception(t);
                    }
                    done.add(o);
                });
            }
            final long left = TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime());
            if (left <= 0) {
                throw new IOException("YouTube took too long to answer");
            }
            final Outcome<T> o = done.poll(
                    started < ways.size() ? Math.min(headStartMs, left) : left, TimeUnit.MILLISECONDS);
            if (o == null) {
                continue; // no answer yet: start the next way too
            }
            if (o.error == null) {
                return o.value;
            }
            errors.add(o.error);
            running--;
            if (running == 0 && started >= ways.size()) {
                return null;
            }
        }
    }
}
