package com.soulleak.mobile.soul;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Hears from Android how an update started by {@link Updater} is going. Not exported: only Android can reach it. */
public final class UpdateReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(final Context c, final Intent i) {
        final int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_SUCCESS || status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            return; // done, or the person tapped Cancel
        }
        try {
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                final Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                if (ask != null) {
                    c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    return;
                }
            }
            Log.w("SoulUpdate", "quiet update: " + status + " " + i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            Updater.openInstaller(c);
        } catch (final RuntimeException e) {
            Log.w("SoulUpdate", "couldn't open the installer: " + e.getMessage());
        }
    }
}
