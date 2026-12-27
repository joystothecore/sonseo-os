package com.sonseo.os;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/** The web app as it is. The page reaches the phone's alarms through {@link Bridge}. */
public class MainActivity extends Activity {
    private static final String HOST = Sync.HOST;
    private static final int ASK = 1;
    private static final int PICK = 2;
    private static final int PLACE = 3;
    private static final int FILES = 4;
    /** True while the page is on screen and can speak for itself. */
    static volatile boolean visible;
    private static final String LOGIN = ".cloudflareaccess.com";
    private WebView web;
    private LinearLayout page;
    private MediaPlayer sample;
    /** The page is waiting to hear if it may read where the phone is. */
    private GeolocationPermissions.Callback placeAsked;
    /** The page is waiting for files for a memo; the camera, when used, writes to {@link #shot}. */
    private ValueCallback<Uri[]> filesAsked;
    private Uri shot;
    /** A video that fills the whole screen. */
    private View film;
    private WebChromeClient.CustomViewCallback filmDone;
    private volatile String hearing = "";
    private volatile String action = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        bars("", "");
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        web = new WebView(this);
        page.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(page);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener((url, agent, disposition, type, size) -> download(Uri.parse(url), type));
        web.addJavascriptInterface(new Bridge(), "SonseoPhone");
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, () -> {
            if (film != null) endFilm();
            else if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
        Updater.changed = () -> runOnUiThread(this::tell);
        if (state == null || web.restoreState(state) == null) web.loadUrl("https://" + HOST + "/");
        // Reopened from the list of recent apps, the old intent comes along once more.
        if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) {
            take(getIntent());
        }
        Phone.update(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        take(intent);
    }

    /** Hands the task of a tapped notice, or a tap on the widget, to the page, which picks it up when ready. */
    private void take(Intent intent) {
        String tapped = NowWidget.tapped(intent);
        if (tapped != null) {
            action = tapped;
            tell();
            return;
        }
        Alarm a = Alarm.from(intent);
        if (a == null) return;
        AlarmReceiver.stop(this, a);
        if (a.tasks().isEmpty()) return;
        try {
            action = new JSONObject().put("act", "go".equals(intent.getAction()) ? "go" : "open")
                    .put("id", a.tasks().get(0)).toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        tell();
    }

    /** The colours behind the phone's own bars, above and below the page; "" is the usual one. */
    void bars(String top, String bottom) {
        int above = colour(top);
        int below = colour(bottom);
        GradientDrawable halves = new GradientDrawable();
        halves.setColors(new int[] {above, above, below, below}, new float[] {0, .5f, .5f, 1});
        page.setBackground(halves);
    }

    private int colour(String hex) {
        return hex != null && hex.matches("#[0-9a-fA-F]{6}") ? Color.parseColor(hex) : getColor(R.color.ground);
    }

    /** Lets the page read the phone's side again. */
    private void tell() {
        web.evaluateJavascript("window.dispatchEvent(new Event('sonseo-phone'))", null);
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        Notices.manager(this).cancel(Phone.BELL);
        // Back from the phone's settings, where installing had to be allowed.
        if (Updater.step().equals("allow")) {
            if (getPackageManager().canRequestPackageInstalls()) Updater.start(getApplicationContext());
            else Updater.set("");
        }
        tell();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onPause() {
        super.onPause();
        visible = false;
        hush();
        // Keeps the login when the phone closes the app without warning.
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        Updater.changed = null;
        web.destroy();
        super.onDestroy();
    }

    private final class Client extends WebViewClient {
        @Override
        public void onPageStarted(WebView view, String url, Bitmap icon) {
            bars("", "");
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri to = request.getUrl();
            String host = String.valueOf(to.getHost());
            if ("https".equals(to.getScheme()) && (host.equals(HOST) || host.endsWith(LOGIN))) return false;
            String from = String.valueOf(Uri.parse(String.valueOf(view.getUrl())).getHost());
            if (from.endsWith(LOGIN)) {
                // Google refuses to sign in inside another app's page.
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage("앱 안에서는 이 버튼으로 로그인할 수 없어요. 이메일로 코드를 받아 로그인해 주세요.")
                        .setPositiveButton("확인", null).show();
                return true;
            }
            if ("https".equals(to.getScheme()) || "http".equals(to.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, to));
                } catch (ActivityNotFoundException e) {
                    toast("이 주소를 열 앱이 없어요");
                }
            }
            return true;
        }
    }

    /** What the page asks of the phone: files for a memo, the whole screen for a video, and where it is. */
    private final class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> answer, FileChooserParams asked) {
            chosen(null);
            filesAsked = answer;
            boolean picture = asked.getAcceptTypes().length > 0 && asked.getAcceptTypes()[0].startsWith("image/");
            // For pictures, the gallery and Google Photos: asked for content, the phone only offers its
            // list of files. That list is for the rest, and holds Google Drive when that app is there.
            Intent pick = (picture
                    ? new Intent(Intent.ACTION_PICK).setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*")
                    : new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"))
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, asked.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            Intent list = Intent.createChooser(pick, picture ? "사진 넣기" : "파일 넣기");
            if (picture) {
                shot = newPicture();
                if (shot != null) {
                    list.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {
                            new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot)
                                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION)});
                }
            }
            try {
                startActivityForResult(list, FILES);
            } catch (ActivityNotFoundException e) {
                chosen(null);
                toast("폰에서 파일을 고르는 화면을 열지 못했어요");
            }
            return true;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback done) {
            if (film != null) {
                done.onCustomViewHidden();
                return;
            }
            film = view;
            filmDone = done;
            view.setBackgroundColor(Color.BLACK);
            addContentView(view, new ViewGroup.LayoutParams(-1, -1));
            getWindow().getInsetsController().hide(WindowInsets.Type.systemBars());
        }

        @Override
        public void onHideCustomView() {
            endFilm();
        }

        /** Our own page, and no other, may read the rough place of the phone for the weather. */
        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback answer) {
            Uri from = Uri.parse(origin);
            if (!"https".equals(from.getScheme()) || !HOST.equals(from.getHost())) {
                answer.invoke(origin, false, false);
            } else if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED) {
                answer.invoke(origin, true, false);
            } else {
                placeAsked = answer;
                requestPermissions(new String[] {Manifest.permission.ACCESS_COARSE_LOCATION}, PLACE);
            }
        }

        @Override
        public void onGeolocationPermissionsHidePrompt() {
            placeAsked = null;
        }
    }

    private void endFilm() {
        if (film == null) return;
        ((ViewGroup) film.getParent()).removeView(film);
        film = null;
        getWindow().getInsetsController().show(WindowInsets.Type.systemBars());
        filmDone.onCustomViewHidden();
        filmDone = null;
    }

    /** An empty picture in the gallery for the camera to fill. */
    private Uri newPicture() {
        ContentValues row = new ContentValues();
        row.put(MediaStore.Images.Media.DISPLAY_NAME, "SONSEO_" + System.currentTimeMillis() + ".jpg");
        row.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
        try {
            return getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, row);
        } catch (RuntimeException e) {
            // Without it the gallery can still be used.
            return null;
        }
    }

    /** Hands the page what was chosen; null when nothing was. */
    private void chosen(Uri[] files) {
        if (shot != null && (files == null || files.length != 1 || !shot.equals(files[0]))) {
            getContentResolver().delete(shot, null, null);
        }
        shot = null;
        if (filesAsked != null) filesAsked.onReceiveValue(files);
        filesAsked = null;
    }

    private Uri[] files(int result, Intent data) {
        if (result != RESULT_OK) return null;
        List<Uri> all = new ArrayList<>();
        ClipData many = data == null ? null : data.getClipData();
        for (int i = 0; many != null && i < many.getItemCount(); i++) all.add(many.getItemAt(i).getUri());
        if (all.isEmpty() && data != null && data.getData() != null) all.add(data.getData());
        // The camera answers without saying where: it was told.
        if (all.isEmpty() && shot != null) all.add(shot);
        // Only what another app hands over, never a file of this app's own.
        all.removeIf(u -> u == null || !"content".equals(u.getScheme()));
        return all.isEmpty() ? null : all.toArray(new Uri[0]);
    }

    /** Saves a memo's file to the phone's download folder, signed in as the page is. */
    private void download(Uri from, String type) {
        if (!"https".equals(from.getScheme()) || !HOST.equals(from.getHost())) return;
        String name = String.valueOf(from.getQueryParameter("name")).replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]+", " ").trim();
        if (name.isEmpty() || name.startsWith(".")) name = "file" + name;
        String cookie = CookieManager.getInstance().getCookie(from.toString());
        try {
            getSystemService(DownloadManager.class).enqueue(new DownloadManager.Request(from)
                    .addRequestHeader("Cookie", cookie == null ? "" : cookie)
                    .setTitle(name).setMimeType(type)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name));
            toast("폰의 다운로드 폴더에 받고 있어요");
        } catch (RuntimeException e) {
            toast("내려받지 못했어요");
        }
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private void hear(String level) {
        hush();
        if (level.equals(Alarm.SONG)) {
            sample = Song.play(this);
            if (sample != null) hearing = level;
        } else {
            Ringtone tone = RingtoneManager.getRingtone(this,
                    RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION));
            if (tone != null) tone.play();
        }
    }

    private void hush() {
        if (sample != null) sample.release();
        sample = null;
        hearing = "";
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == PLACE) {
            boolean allowed = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            if (placeAsked != null) placeAsked.invoke("https://" + HOST, allowed, false);
            placeAsked = null;
            return;
        }
        Phone.store(this).edit().putBoolean("asked", true).commit();
        tell();
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == FILES) {
            chosen(files(result, data));
            return;
        }
        Uri song = code == PICK && result == RESULT_OK && data != null ? data.getData() : null;
        if (song == null) return;
        String name = "";
        try {
            getContentResolver().takePersistableUriPermission(song, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try (Cursor row = getContentResolver().query(song,
                    new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (row != null && row.moveToFirst() && !row.isNull(0)) name = row.getString(0);
            }
            JSONObject set = Phone.settings(this).put("own", true);
            Phone.store(this).edit().putString("song", song.toString())
                    .putString("songName", name.replaceFirst("\\.[^.]{1,5}$", "")).commit();
            Phone.save(this, set.toString());
        } catch (SecurityException | JSONException e) {
            toast("이 노래는 쓸 수 없어요. 다른 노래를 골라 주세요.");
        }
        tell();
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            toast("폰의 설정 앱에서 열어 주세요");
        }
    }

    /** What the page may do on the phone. Its calls arrive on another thread. */
    private final class Bridge {
        /** Settings and permissions, as the page shows them. */
        @JavascriptInterface
        public String state() {
            NotificationManager notices = getSystemService(NotificationManager.class);
            SharedPreferences store = Phone.store(MainActivity.this);
            try {
                return Phone.settings(MainActivity.this)
                        .put("allowed", notices.areNotificationsEnabled())
                        .put("full", notices.canUseFullScreenIntent())
                        .put("asked", store.getBoolean("asked", false))
                        .put("song", store.getString("songName", ""))
                        .put("picked", !store.getString("song", "").isEmpty())
                        .put("update", Updater.step())
                        .put("hearing", hearing).toString();
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
        }

        @JavascriptInterface
        public void save(String json) {
            Phone.save(MainActivity.this, json);
        }

        @JavascriptInterface
        public void push(String json) {
            Phone.push(MainActivity.this, json);
        }

        /** The page may offer to put files in a memo: this version can choose and save them. */
        @JavascriptInterface
        public boolean files() {
            return true;
        }

        /** The page compares this with the version that lies next to it. */
        @JavascriptInterface
        public int version() {
            return (int) Updater.version(MainActivity.this);
        }

        @JavascriptInterface
        public void update() {
            runOnUiThread(() -> {
                if (getPackageManager().canRequestPackageInstalls()) {
                    Updater.start(getApplicationContext());
                    return;
                }
                Updater.set("allow");
                open(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())));
            });
        }

        /** The task of a tapped notice, once. */
        @JavascriptInterface
        public String take() {
            String taken = action;
            action = "";
            return taken;
        }

        /** A screen that reaches the edges of the page names the colours it has there. */
        @JavascriptInterface
        public void bars(String top, String bottom) {
            runOnUiThread(() -> MainActivity.this.bars(top, bottom));
        }

        @JavascriptInterface
        public void ask() {
            runOnUiThread(() ->
                    requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, ASK));
        }

        @JavascriptInterface
        public void allowFull() {
            runOnUiThread(() -> open(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:" + getPackageName()))));
        }

        @JavascriptInterface
        public void test() {
            Notices.manager(MainActivity.this).notify(Phone.TEST, Notices.build(MainActivity.this,
                    Alarm.notice(Phone.TEST, Alarm.SOUND, "알림 확인", "이렇게 알려 줄게요", Phone.now()), false));
        }

        @JavascriptInterface
        public void hear(String level) {
            runOnUiThread(() -> {
                MainActivity.this.hear(level);
                tell();
            });
        }

        @JavascriptInterface
        public void hush() {
            runOnUiThread(() -> {
                MainActivity.this.hush();
                tell();
            });
        }

        @JavascriptInterface
        public void pickSong() {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                            .addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*"), PICK);
                } catch (ActivityNotFoundException e) {
                    toast("폰에서 노래를 고르는 화면을 열지 못했어요");
                }
            });
        }
    }
}
