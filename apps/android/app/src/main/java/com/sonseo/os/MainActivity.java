package com.sonseo.os;

import android.Manifest;
import android.app.Activity;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.Toast;

/** The web app as it is, plus a button that tries out the alarms. */
public class MainActivity extends Activity {
    private static final String HOST = "sonseo-os-web.pages.dev";
    private static final String LOGIN = ".cloudflareaccess.com";
    private WebView web;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        web = new WebView(this);
        page.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        Button test = new Button(this);
        test.setText("알림 시험");
        test.setOnClickListener(v -> menu());
        page.addView(test, new LinearLayout.LayoutParams(-1, -2));
        setContentView(page);
        int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        getWindow().getInsetsController().setSystemBarsAppearance(light, light);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new Client());
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, () -> {
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl("https://" + HOST + "/");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Alarm a = Alarm.from(intent);
        if (a != null) toast("'" + a.title() + "' 알림에서 열었어요");
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // Keeps the login when the phone closes the app without warning.
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private final class Client extends WebViewClient {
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

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private void menu() {
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !getPreferences(MODE_PRIVATE).getBoolean("asked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked", true).apply();
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
            return;
        }
        String[] items = {"1분 뒤 알람 노래", "1분 뒤 알림음", "1분 뒤 팝업만",
                "5분 뒤 알람 노래 (폰을 껐다 켜 보기)", "권한 확인"};
        new AlertDialog.Builder(this).setTitle("알림 시험").setItems(items, (d, i) -> {
            switch (i) {
                case 0 -> set(1, Alarm.SONG, 1);
                case 1 -> set(2, Alarm.SOUND, 1);
                case 2 -> set(3, Alarm.POPUP, 1);
                case 3 -> set(4, Alarm.SONG, 5);
                default -> permissions();
            }
        }).show();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        menu();
    }

    private void set(int id, String level, int minutes) {
        if (!getSystemService(NotificationManager.class).areNotificationsEnabled()) {
            permissions();
            return;
        }
        String title = switch (level) {
            case Alarm.SONG -> "알람 노래 시험";
            case Alarm.SOUND -> "알림음 시험";
            default -> "팝업 시험";
        };
        Alarms.set(this, new Alarm(id, level, title, System.currentTimeMillis() + minutes * 60_000L, false));
        toast(minutes + "분 뒤에 울려요. 앱을 닫고 화면을 꺼도 돼요.");
    }

    private void permissions() {
        NotificationManager notices = getSystemService(NotificationManager.class);
        boolean show = notices.areNotificationsEnabled();
        boolean full = notices.canUseFullScreenIntent();
        boolean exact = getSystemService(AlarmManager.class).canScheduleExactAlarms();
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("권한 확인").setMessage(
                "알림: " + word(show) + "\n전체 화면 알람: " + word(full) + "\n제시간 알람: " + word(exact));
        if (!show) {
            b.setPositiveButton("알림 켜기", (d, i) -> startActivity(
                    new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));
        } else if (!full) {
            b.setPositiveButton("전체 화면 켜기", (d, i) -> startActivity(
                    new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:" + getPackageName()))));
        }
        b.setNegativeButton("닫기", null).show();
    }

    private static String word(boolean on) {
        return on ? "켜짐" : "꺼짐";
    }
}
