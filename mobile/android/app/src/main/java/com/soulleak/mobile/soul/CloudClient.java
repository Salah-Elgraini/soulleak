package com.soulleak.mobile.soul;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Soulleak Cloud: the same accounts and the same table as the desktop app (its src/main/cloud.js). The page asks
 * for sign in, pull and push; it never sees the session, which is kept encrypted by {@link SecretBox}.
 */
final class CloudClient {

    /** Sends one request. An IOException means there is no connection. */
    interface Http {
        Reply send(String method, String url, Map<String, String> headers, String body) throws IOException;
    }

    static final class Reply {
        final int status;
        final String text;

        Reply(final int status, final String text) {
            this.status = status;
            this.text = text == null ? "" : text;
        }
    }

    /** Keeps the session between launches. */
    interface Box {
        String load();

        void save(String value);
    }

    /** A problem the page shows to the person. */
    static final class CloudException extends Exception {
        final boolean offline;
        final boolean signedOut;
        final int status;
        final String code;

        CloudException(final String message, final int status, final String code,
                       final boolean offline, final boolean signedOut) {
            super(message);
            this.status = status;
            this.code = code;
            this.offline = offline;
            this.signedOut = signedOut;
        }
    }

    static final String URL = "https://mwvctyrgfwghswsvcfuj.supabase.co";
    /** The desktop app's public key: it only allows what the table's row-level security allows. */
    private static final String KEY = "sb_publishable_PYJFWW3_OYp7lyafSAL3uw_zjLiXMzK";
    private static final String TABLE = "/rest/v1/soulleak_vaults";
    private static final int MAX_BYTES = 8 * 1024 * 1024;

    private final String base;
    private final Http http;
    private final Box box;
    private JSONObject session;
    private boolean loaded;

    CloudClient(final String base, final Http http, final Box box) {
        this.base = base;
        this.http = http;
        this.box = box;
    }

    // ------------------------------------------------------------ login

    synchronized JSONObject status() throws JSONException {
        load();
        final JSONObject o = new JSONObject();
        o.put("signedIn", session != null);
        if (session != null) {
            o.put("userId", session.getString("userId"));
            o.put("username", session.optString("username", ""));
        }
        return o;
    }

    synchronized JSONObject signIn(final String username, final String password) throws Exception {
        final String name = clean(username);
        if (name.isEmpty() || password == null || password.isEmpty()) {
            throw plain("Enter your username and password.");
        }
        // Usernames map to a private internal address; an account made with a real email can use that.
        final JSONObject body = new JSONObject();
        body.put("email", name.contains("@") ? name : name + "@soulleak.local");
        body.put("password", password);
        take(new JSONObject(call("POST", "/auth/v1/token?grant_type=password", null, body.toString(), null)),
                name.contains("@") ? "" : name);
        return status();
    }

    synchronized JSONObject signUp(final String username, final String password) throws Exception {
        final String name = clean(username);
        if (!name.matches("[a-z0-9_]{3,20}")) {
            throw plain("Usernames are 3 to 20 characters: a-z, 0-9 and _.");
        }
        if (password == null || password.length() < 6) {
            throw plain("Choose a longer password (at least 6 characters).");
        }
        final JSONObject body = new JSONObject();
        body.put("email", name + "@soulleak.local");
        body.put("password", password);
        body.put("data", new JSONObject().put("username", name));
        final JSONObject r = new JSONObject(call("POST", "/auth/v1/signup", null, body.toString(), null));
        if (!r.has("access_token")) {
            throw plain("Your account was created. Sign in with your username and password.");
        }
        take(r, name);
        return status();
    }

    /** A new recovery code; the old one stops working. It is only ever returned to be shown once: never saved or logged. */
    String newRecoveryCode() throws Exception {
        return value(call("POST", "/rest/v1/rpc/soulleak_new_recovery_code", token(), "{}", null));
    }

    /** Swaps a recovery code for a new password and signs in. "code" is the next recovery code. */
    synchronized JSONObject resetPassword(final String username, final String code, final String password) throws Exception {
        final String name = clean(username);
        if (!name.matches("[a-z0-9_]{3,20}") || code == null || code.trim().isEmpty()) {
            throw plain("Enter your username and recovery code.");
        }
        if (password == null || password.length() < 6) {
            throw plain("Choose a longer password (at least 6 characters).");
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw plain("Choose a shorter password (72 characters at most).");
        }
        final JSONObject body = new JSONObject();
        body.put("p_username", name);
        body.put("p_code", code.trim());
        body.put("p_password", password);
        final String next;
        try {
            next = value(call("POST", "/rest/v1/rpc/soulleak_reset_password", null, body.toString(), null));
        } catch (final CloudException e) {
            // The answer may be lost after the password was changed, and the code only works once.
            throw e.offline ? plain("Soulleak Cloud didn't answer. Try signing in with your new password. "
                    + "If that fails, try this again.") : e;
        }
        if (next.isEmpty()) {
            throw plain("Wrong username or recovery code.");
        }
        // The password is changed from here on: the new code must reach the page even if signing in fails.
        JSONObject r;
        try {
            r = signIn(name, password);
        } catch (final Exception e) {
            session = null;
            box.save(null);
            r = status();
        }
        r.put("code", next);
        return r;
    }

    /** The text in a one-value JSON answer, or "" for null. */
    private static String value(final String json) throws JSONException {
        final JSONArray a = new JSONArray("[" + json + "]");
        return a.length() == 0 || a.isNull(0) ? "" : a.getString(0);
    }

    synchronized void signOut() {
        load();
        final String token = session == null ? null : session.optString("access", "");
        session = null;
        box.save(null);
        if (token != null && !token.isEmpty()) {
            try {
                call("POST", "/auth/v1/logout?scope=local", token, null, null);
            } catch (final Exception ignored) {
                // this phone has forgotten the session either way
            }
        }
    }

    // ------------------------------------------------------------ library

    /** The row as the server wrote it: the page reads it, so no number changes on the way. */
    String pull() throws Exception {
        final String token = token();
        return call("GET", TABLE + "?user_id=eq." + enc(userId()) + "&select=vault_data,updated_at", token, null, null);
    }

    String head() throws Exception {
        final String token = token();
        return call("GET", TABLE + "?user_id=eq." + enc(userId()) + "&select=updated_at", token, null, null);
    }

    /**
     * Saves the library, but only if the cloud still has the version it was made from.
     *
     * @param expected that version's updated_at, or empty if there was none
     * @return the new updated_at, or null if another device saved something in between
     */
    String push(final String vault, final String expected) throws Exception {
        if (vault == null || !vault.startsWith("{")) {
            throw plain("Nothing to sync.");
        }
        final String token = token();
        final String user;
        final String name;
        synchronized (this) {
            user = userId();
            name = session == null ? "" : session.optString("username", "");
        }
        final String row = "{\"user_id\":" + JSONObject.quote(user) + ",\"username\":" + JSONObject.quote(name)
                + ",\"updated_at\":" + JSONObject.quote(Instant.now().toString()) + ",\"vault_data\":" + vault + "}";
        if (row.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw plain("Your library is too big to sync (over 8 MB).");
        }
        final String text;
        if (expected == null || expected.isEmpty()) {
            try {
                text = call("POST", TABLE + "?select=updated_at", token, row, "return=representation");
            } catch (final CloudException e) {
                if (e.status == 409) {
                    return null; // another device was first
                }
                throw e;
            }
        } else {
            text = call("PATCH", TABLE + "?user_id=eq." + enc(user) + "&updated_at=eq." + enc(expected)
                    + "&select=updated_at", token, row, "return=representation");
        }
        final JSONArray rows = new JSONArray(text);
        return rows.length() == 0 ? null : rows.getJSONObject(0).optString("updated_at", "");
    }

    // ------------------------------------------------------------ session

    private void load() {
        if (loaded) {
            return;
        }
        loaded = true;
        try {
            final String saved = box.load();
            session = saved == null || saved.isEmpty() ? null : new JSONObject(saved);
        } catch (final Exception e) {
            session = null;
        }
    }

    private synchronized String userId() throws CloudException {
        if (session == null) {
            throw signedOut();
        }
        return session.optString("userId", "");
    }

    private void take(final JSONObject r, final String username) throws Exception {
        final JSONObject user = r.optJSONObject("user");
        if (user == null || r.optString("access_token", "").isEmpty() || r.optString("refresh_token", "").isEmpty()) {
            throw plain("Sign in failed. Try again.");
        }
        String name = username;
        final JSONObject meta = user.optJSONObject("user_metadata");
        if (name.isEmpty() && meta != null) {
            name = meta.optString("username", "");
        }
        if (name.isEmpty() && session != null) {
            name = session.optString("username", "");
        }
        if (name.isEmpty()) {
            name = user.optString("email", "").split("@")[0];
        }
        final JSONObject s = new JSONObject();
        s.put("access", r.getString("access_token"));
        s.put("refresh", r.getString("refresh_token"));
        s.put("until", System.currentTimeMillis() + r.optLong("expires_in", 3600) * 1000);
        s.put("userId", user.getString("id"));
        s.put("username", name);
        session = s;
        loaded = true;
        box.save(s.toString());
    }

    /** A valid access token, renewed when it is about to expire. One caller at a time: each renewal works once. */
    private synchronized String token() throws Exception {
        load();
        if (session == null) {
            throw signedOut();
        }
        if (session.optLong("until", 0) - 60_000 > System.currentTimeMillis()) {
            return session.getString("access");
        }
        try {
            take(new JSONObject(call("POST", "/auth/v1/token?grant_type=refresh_token", null,
                    new JSONObject().put("refresh_token", session.getString("refresh")).toString(), null)), "");
        } catch (final CloudException e) {
            if (e.status == 400 || e.status == 401 || e.status == 403) {
                session = null; // signed out elsewhere, or the password changed
                box.save(null);
                throw signedOut();
            }
            throw e;
        }
        return session.getString("access");
    }

    // ------------------------------------------------------------ requests

    private String call(final String method, final String path, final String token, final String body,
                        final String prefer) throws CloudException {
        final Map<String, String> h = new LinkedHashMap<>();
        h.put("apikey", KEY);
        h.put("Authorization", "Bearer " + (token == null ? KEY : token));
        if (body != null) {
            h.put("Content-Type", "application/json");
        }
        if (prefer != null) {
            h.put("Prefer", prefer);
        }
        final Reply r;
        try {
            r = http.send(method, base + path, h, body);
        } catch (final IOException e) {
            throw new CloudException("You're offline or Soulleak Cloud can't be reached.", 0, "", true, false);
        }
        if (r.status < 200 || r.status > 299) {
            throw refusal(r);
        }
        return r.text;
    }

    private static CloudException refusal(final Reply r) {
        String code = "";
        String msg = "";
        try {
            final JSONObject o = new JSONObject(r.text);
            code = o.optString("error_code", o.optString("code", o.optString("error", "")));
            msg = o.optString("msg", o.optString("message", o.optString("error_description", "")));
        } catch (final JSONException ignored) {
            // not a JSON answer
        }
        final String all = (code + " " + msg).toLowerCase(Locale.ROOT);
        final String say;
        if (all.contains("invalid_credentials") || all.contains("invalid login")) {
            say = "Wrong username or password.";
        } else if (all.contains("user_already_exists") || all.contains("already registered")) {
            say = "That username is taken. Pick another one, or sign in if it's yours.";
        } else if (all.contains("weak_password") || all.contains("at least 6")) {
            say = "Choose a longer password (at least 6 characters).";
        } else if (r.status == 429 || all.contains("rate limit") || all.contains("too many")) {
            say = "Too many tries. Wait a minute and try again.";
        } else if (all.contains("signup") && all.contains("disabled")) {
            say = "New accounts are switched off right now.";
        } else if (all.contains("pgrst202")) {
            say = "Password recovery isn't switched on for Soulleak Cloud yet.";
        } else if (r.status >= 500) {
            say = "Soulleak Cloud has a problem right now. Try again later.";
        } else {
            say = msg.isEmpty() ? "Cloud error (" + r.status + ")" : msg;
        }
        return new CloudException(say, r.status, code, false, false);
    }

    private static CloudException signedOut() {
        return new CloudException("You were signed out. Sign in again.", 0, "", false, true);
    }

    private static CloudException plain(final String message) {
        return new CloudException(message, 0, "", false, false);
    }

    private static String clean(final String username) {
        return username == null ? "" : username.trim().toLowerCase(Locale.ROOT);
    }

    private static String enc(final String s) throws IOException {
        return URLEncoder.encode(s, "UTF-8");
    }
}
