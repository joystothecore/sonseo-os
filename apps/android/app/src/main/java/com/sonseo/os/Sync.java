package com.sonseo.os;

import android.content.Context;
import android.webkit.CookieManager;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;

/** Reads the tasks and the energy mode with the app's own login while the app is closed. */
final class Sync {
    static final String HOST = "sonseo-os-web.pages.dev";
    private static final int WAIT_MS = 12_000;

    private Sync() {}

    static void start(Context c, Runnable done) {
        long asked = Phone.now();
        String cookie;
        boolean known = true;
        try {
            cookie = CookieManager.getInstance().getCookie("https://" + HOST + "/");
        } catch (RuntimeException e) {
            cookie = null; // The phone is updating its web view.
            known = false;
        }
        String login = cookie;
        if (known && login == null) Phone.signedOut(c);
        new Thread(() -> {
            try {
                JSONObject tasks = login == null ? null : get(c, "/api/tasks", login);
                JSONObject now = tasks == null ? null : get(c, "/api/now", login);
                JSONObject day = now == null ? null
                        : get(c, "/api/daily/today?date=" + Phone.today(now, asked), login);
                Phone.fetched(c, tasks, now, day, asked);
            } finally {
                done.run();
            }
        }).start();
    }

    /** Null without a network or when the login ran out; the alarms already set stay. */
    private static JSONObject get(Context c, String path, String cookie) {
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) URI.create("https://" + HOST + path).toURL().openConnection();
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(WAIT_MS);
            http.setReadTimeout(WAIT_MS);
            http.setUseCaches(false);
            http.setRequestProperty("Cookie", cookie);
            http.setRequestProperty("Accept", "application/json");
            int code = http.getResponseCode();
            // Without a login the answer is a way to the login page.
            if (code == 302 || code == 401 || code == 403) Phone.signedOut(c);
            if (code != 200) return null;
            try (InputStream in = http.getInputStream()) {
                JSONObject body = new JSONObject(new String(in.readAllBytes(), StandardCharsets.UTF_8));
                return body.optBoolean("ok") ? body : null;
            }
        } catch (IOException | JSONException e) {
            return null;
        } finally {
            if (http != null) http.disconnect();
        }
    }
}
