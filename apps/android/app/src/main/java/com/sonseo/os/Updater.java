package com.sonseo.os;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.webkit.CookieManager;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/**
 * Puts the version that lies next to the web app over this one. The phone itself only takes
 * a file signed with the same key.
 */
final class Updater {
    static final String RESULT = "com.sonseo.os.INSTALL_RESULT";
    static final String FILE = "/app/sonseo-os.apk";
    static final String[] FONTS = {"pfstardust-extrabold.ttf", "pfstardust-regular.ttf"};
    private static final int WAIT_MS = 30_000;

    /** What the page shows: "" at rest, "allow", "get", "install", or "fail:" and why. */
    private static volatile String step = "";
    /** Tells the page to look again; null while there is no page. */
    static volatile Runnable changed;

    private Updater() {}

    static String step() {
        return step;
    }

    static void set(String next) {
        step = next;
        Runnable tell = changed;
        if (tell != null) tell.run();
    }

    static void start(Context c) {
        if (step.equals("get")) return;
        String cookie = CookieManager.getInstance().getCookie("https://" + Sync.HOST + "/");
        set("get");
        new Thread(() -> {
            File apk = new File(c.getCacheDir(), "update.apk");
            try {
                fetch(apk, cookie == null ? "" : cookie);
                if (!newer(c, apk)) throw new Failed("file");
                keepFonts(c);
                install(c, apk);
            } catch (Failed e) {
                set("fail:" + e.getMessage());
            } catch (IOException | RuntimeException e) {
                set("fail:net");
            } finally {
                apk.delete();
            }
        }).start();
    }

    private static final class Failed extends IOException {
        Failed(String why) {
            super(why);
        }
    }

    private static void fetch(File to, String cookie) throws IOException {
        HttpURLConnection http = (HttpURLConnection)
                URI.create("https://" + Sync.HOST + FILE).toURL().openConnection();
        try {
            http.setInstanceFollowRedirects(false);
            http.setConnectTimeout(WAIT_MS);
            http.setReadTimeout(WAIT_MS);
            http.setUseCaches(false);
            http.setRequestProperty("Cookie", cookie);
            int code = http.getResponseCode();
            // Without a login the answer is a way to the login page.
            if (code == 302 || code == 401 || code == 403) throw new Failed("login");
            if (code != 200) throw new Failed("net");
            try (InputStream in = http.getInputStream()) {
                Files.copy(in, to.toPath(), StandardCopyOption.REPLACE_EXISTING);
            }
        } finally {
            http.disconnect();
        }
    }

    /** False as well for anything that is not an app, such as a page sent in its place. */
    static boolean newer(Context c, File apk) {
        PackageManager m = c.getPackageManager();
        PackageInfo there = m.getPackageArchiveInfo(apk.getPath(), 0);
        return there != null && c.getPackageName().equals(there.packageName)
                && there.getLongVersionCode() > version(c);
    }

    static long version(Context c) {
        try {
            return c.getPackageManager().getPackageInfo(c.getPackageName(),
                    PackageManager.PackageInfoFlags.of(0)).getLongVersionCode();
        } catch (PackageManager.NameNotFoundException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The versions next to the web app come without the widget's small fonts, so this one leaves them behind. */
    static void keepFonts(Context c) throws IOException {
        for (String name : FONTS) {
            File kept = new File(c.getFilesDir(), name);
            if (kept.exists()) continue;
            File part = new File(c.getFilesDir(), name + ".part");
            try (InputStream in = c.getAssets().open(name)) {
                Files.copy(in, part.toPath(), StandardCopyOption.REPLACE_EXISTING);
            } catch (java.io.FileNotFoundException e) {
                continue;
            }
            Files.move(part.toPath(), kept.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static void install(Context c, File apk) throws IOException {
        PackageInstaller installer = c.getPackageManager().getPackageInstaller();
        // One left from a try that was given up.
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
            installer.abandonSession(old.getSessionId());
        }
        PackageInstaller.SessionParams how =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        how.setAppPackageName(c.getPackageName());
        how.setSize(apk.length());
        // The owner has just pressed the button; the phone may still ask once more.
        how.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = installer.createSession(how);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (OutputStream out = session.openWrite("app", 0, apk.length())) {
                Files.copy(apk.toPath(), out);
                session.fsync(out);
            }
            Phone.store(c).edit().putBoolean("updating", true).commit();
            set("install");
            // The phone writes its answer into the intent, so it has to be mutable.
            session.commit(PendingIntent.getBroadcast(c, 0,
                    new Intent(c, AlarmReceiver.class).setAction(RESULT),
                    PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT).getIntentSender());
        }
    }

    static void result(Context c, Intent answer) {
        int status = answer.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent ask = answer.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
            if (ask != null) c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) return;
        // The one that was abandoned for a new try answers too.
        if (step.equals("get")) return;
        Phone.store(c).edit().remove("updating").commit();
        set(status == PackageInstaller.STATUS_FAILURE_ABORTED ? "" : "fail:phone");
    }

    /** The phone closes the app to replace it, so a notice says it is done and opens it again. */
    static void replaced(Context c) {
        if (!Phone.store(c).getBoolean("updating", false)) return;
        Phone.store(c).edit().remove("updating").commit();
        Notices.manager(c).notify(Phone.UPDATED, Notices.build(c, Alarm.notice(Phone.UPDATED, Alarm.POPUP,
                "앱을 업데이트했어요", "누르면 다시 열려요", Phone.now()), false));
    }
}
