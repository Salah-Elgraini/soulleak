package com.soulleak.mobile.soul;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Keeps the cloud session encrypted with a key that never leaves this phone's key store. */
final class SecretBox implements CloudClient.Box {

    private static final String ALIAS = "soulleak_cloud";
    private static final String CIPHER = "AES/GCM/NoPadding";

    private final SharedPreferences prefs;

    SecretBox(final Context context) {
        prefs = context.getApplicationContext().getSharedPreferences("soul_cloud", Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        final KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        final java.security.Key have = store.getKey(ALIAS, null);
        if (have instanceof SecretKey) {
            return (SecretKey) have;
        }
        final KeyGenerator make = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        make.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return make.generateKey();
    }

    @Override
    public String load() {
        final String saved = prefs.getString("session", null);
        if (saved == null) {
            return null;
        }
        try {
            final byte[] all = Base64.decode(saved, Base64.NO_WRAP);
            final Cipher c = Cipher.getInstance(CIPHER);
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, 12));
            return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
        } catch (final Exception e) {
            Log.w("SoulCloud", "saved session can't be read, sign in again: " + e.getClass().getSimpleName());
            return null; // for example restored from a backup of another phone
        }
    }

    @Override
    public void save(final String value) {
        if (value == null) {
            prefs.edit().remove("session").apply();
            return;
        }
        try {
            final Cipher c = Cipher.getInstance(CIPHER);
            c.init(Cipher.ENCRYPT_MODE, key());
            final byte[] iv = c.getIV();
            final byte[] secret = c.doFinal(value.getBytes(StandardCharsets.UTF_8));
            final byte[] all = new byte[iv.length + secret.length];
            System.arraycopy(iv, 0, all, 0, iv.length);
            System.arraycopy(secret, 0, all, iv.length, secret.length);
            prefs.edit().putString("session", Base64.encodeToString(all, Base64.NO_WRAP)).commit();
        } catch (final Exception e) {
            // Never written unencrypted: the person stays signed in until the app closes.
            Log.w("SoulCloud", "session can't be saved: " + e.getClass().getSimpleName());
            prefs.edit().remove("session").apply();
        }
    }
}
