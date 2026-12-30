package com.soulleak.mobile.soul;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import androidx.annotation.RequiresApi;
import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;

import okhttp3.Request;
import okhttp3.Response;

/**
 * Downloads a new version of the app and has Android install it. Only a file from this repo's GitHub
 * releases with the expected SHA-256 is used, and Android itself refuses an update signed with another key.
 */
final class Updater {

    private static final String FROM = "https://github.com/Salah-Elgraini/soulleak/releases/download/";
    private static final long MAX_BYTES = 200L * 1024 * 1024;

    private Updater() { }

    static String version(final Context c) throws Exception {
        final PackageInfo i = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
        return i.versionName;
    }

    private static File folder(final Context c) {
        return new File(c.getCacheDir(), "updates");
    }

    /** Removes the file of an update that has been installed (or was abandoned). */
    static void cleanUp(final Context c) {
        final File[] old = folder(c).listFiles();
        if (old != null) {
            for (final File f : old) {
                f.delete();
            }
        }
    }

    /** Blocking. The checked file, ready to install. */
    static File fetch(final Context c, final String url, final String sha256, final Downloads.Progress progress)
            throws Exception {
        if (url == null || !url.startsWith(FROM) || sha256 == null || !sha256.matches("[0-9a-f]{64}")) {
            throw new Exception("That isn't a Soulleak release");
        }
        final File dir = folder(c);
        dir.mkdirs();
        final File apk = new File(dir, sha256.substring(0, 16) + ".apk");
        if (!apk.exists() || !sha256.equals(sum(apk))) {
            cleanUp(c);
            final File part = new File(dir, "download.part");
            download(url, part, progress);
            if (!sha256.equals(sum(part))) {
                part.delete();
                throw new Exception("The download was damaged. Try again.");
            }
            if (!part.renameTo(apk)) {
                throw new Exception("Couldn't save the update");
            }
        }
        final PackageInfo i = c.getPackageManager().getPackageArchiveInfo(apk.getPath(), 0);
        if (i == null || !c.getPackageName().equals(i.packageName)) {
            apk.delete();
            throw new Exception("That file isn't Soulleak");
        }
        progress.update(1);
        return apk;
    }

    private static void download(final String url, final File to, final Downloads.Progress progress)
            throws IOException {
        try (Response r = NpDownloader.get().client().newCall(new Request.Builder().url(url).build()).execute()) {
            if (!r.isSuccessful() || r.body() == null) {
                throw new IOException("GitHub returned " + r.code());
            }
            final long total = r.body().contentLength();
            final byte[] buf = new byte[64 * 1024];
            long done = 0;
            int shown = -1;
            try (InputStream in = r.body().byteStream(); OutputStream out = new FileOutputStream(to)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    done += n;
                    if (done > MAX_BYTES) {
                        throw new IOException("The file is too big");
                    }
                    out.write(buf, 0, n);
                    final int percent = total > 0 ? (int) (done * 100 / total) : 0;
                    if (percent != shown) {
                        shown = percent;
                        progress.update(percent / 100.0);
                    }
                }
            }
        }
    }

    private static String sum(final File f) throws Exception {
        final MessageDigest md = MessageDigest.getInstance("SHA-256");
        final byte[] buf = new byte[64 * 1024];
        try (InputStream in = new FileInputStream(f)) {
            int n;
            while ((n = in.read(buf)) > 0) {
                md.update(buf, 0, n);
            }
        }
        final StringBuilder sb = new StringBuilder();
        for (final byte b : md.digest()) {
            sb.append(String.format("%02x", b));
        }
        return sb.toString();
    }

    /** @return false if Android first wants the person's permission to install from this app (its page is opened) */
    static boolean install(final Context c, final File apk) {
        final PackageManager pm = c.getPackageManager();
        if (!pm.canRequestPackageInstalls()) {
            c.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + c.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return false;
        }
        if (quiet() && !quietTried) {
            quietTried = true; // if nothing comes of it, the next tap opens the installer instead
            try {
                installQuietly(c, apk);
                return true;
            } catch (final Exception e) {
                Log.w("SoulUpdate", "no quiet update: " + e.getMessage());
            }
        }
        open(c, apk);
        return true;
    }

    private static boolean quietTried;

    /** From Android 12, an app may update itself without the installer's questions. Android can still ask. */
    static boolean quiet() {
        return Build.VERSION.SDK_INT >= 31;
    }

    @RequiresApi(31)
    private static void installQuietly(final Context c, final File apk) throws IOException {
        final PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        final PackageInstaller.SessionParams p =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(c.getPackageName());
        p.setSize(apk.length());
        p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        final int id = installer.createSession(p);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk);
                 OutputStream out = session.openWrite("soulleak.apk", 0, apk.length())) {
                final byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                }
                session.fsync(out);
            }
            // Android adds the result to this intent, so it has to be mutable. It can only reach our own receiver.
            session.commit(PendingIntent.getBroadcast(c, id, new Intent(c, UpdateReceiver.class),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE).getIntentSender());
        } catch (final IOException | RuntimeException e) {
            try {
                installer.abandonSession(id);
            } catch (final RuntimeException gone) {
                // already closed
            }
            throw e;
        }
    }

    /** Android's own installer, for the update that was just downloaded and checked. */
    static void openInstaller(final Context c) {
        final File[] files = folder(c).listFiles();
        if (files != null) {
            for (final File f : files) {
                if (f.getName().endsWith(".apk")) {
                    open(c, f);
                    return;
                }
            }
        }
    }

    private static void open(final Context c, final File apk) {
        final Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".fileprovider", apk);
        c.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
