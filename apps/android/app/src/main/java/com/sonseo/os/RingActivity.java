package com.sonseo.os;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;


/** The full screen shown over the lock screen while a song plays. */
public class RingActivity extends Activity {
    private Alarm alarm;
    private final Runnable close = this::finish;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        show(intent);
    }

    private void show(Intent intent) {
        alarm = Alarm.from(intent);
        // Opened late, after the song was already answered.
        if (alarm == null || RingService.ringing == null) {
            finish();
            return;
        }
        RingService.onStop = close;
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            v.setPadding(bars.left + dp(24), bars.top + dp(16), bars.right + dp(24), bars.bottom + dp(20));
            return WindowInsets.CONSUMED;
        });

        // Lying on its side the phone is too low for the plant and three rows.
        var screen = getResources().getConfiguration();
        boolean low = screen.screenHeightDp < 500;
        boolean row = low && screen.screenWidthDp >= 480;
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setGravity(Gravity.CENTER);
        words.addView(text(Phone.hour(Phone.now()), low ? 48 : 76, true));
        Bitmap plant = low || screen.screenHeightDp < 620 ? null : plant();
        if (plant != null) {
            BitmapDrawable picture = new BitmapDrawable(getResources(), plant);
            picture.setFilterBitmap(false);
            ImageView view = new ImageView(this);
            view.setImageDrawable(picture);
            view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            LinearLayout.LayoutParams at = new LinearLayout.LayoutParams(dp(128), dp(168));
            at.topMargin = dp(20);
            words.addView(view, at);
        }
        TextView note = text(alarm.note(), 18, true);
        note.setTextColor(0xfff6d3da);
        note.setPadding(0, dp(low ? 4 : 20), 0, 0);
        words.addView(note);
        words.addView(text(alarm.title(), low || alarm.title().length() > 18 ? 28 : 36, true));
        page.addView(words, new LinearLayout.LayoutParams(-1, 0, 1));

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(row ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        LinearLayout pair = row ? buttons : new LinearLayout(this);
        button(buttons, row ? 2 : 0, "실행하기", true, () -> {
            KeyguardManager guard = getSystemService(KeyguardManager.class);
            if (!guard.isKeyguardLocked()) {
                start();
                return;
            }
            guard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    start();
                }
            });
        });
        button(pair, 1, "10분 뒤 다시", false, () -> AlarmReceiver.snooze(this, alarm));
        button(pair, 1, "알람 끄기", false, () -> AlarmReceiver.stop(this, alarm));
        if (!row) buttons.addView(pair, new LinearLayout.LayoutParams(-1, -2));
        page.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
        setContentView(page);
    }

    /** Today's plant as the app last drew it; none when that was another day. */
    private Bitmap plant() {
        String data = Phone.store(this).getString("plant", "");
        int comma = data.indexOf(',');
        if (comma < 0 || Phone.store(this).getLong("plantUntil", 0) < Phone.now()) return null;
        try {
            byte[] png = Base64.decode(data.substring(comma + 1), Base64.DEFAULT);
            return BitmapFactory.decodeByteArray(png, 0, png.length);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private void start() {
        startActivity(Notices.open(this, alarm, "go"));
        AlarmReceiver.stop(this, alarm);
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        if (alarm != null) show(alarm.put(getIntent()));
    }

    @Override
    protected void onDestroy() {
        if (RingService.onStop == close) RingService.onStop = null;
        super.onDestroy();
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private TextView text(String s, int sp, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(Color.WHITE);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(4), 0, dp(4));
        t.setMaxLines(3);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    /** A share of 0 takes the whole width. */
    private void button(LinearLayout to, int share, String label, boolean main, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(main ? 23 : 18);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(main ? 0xff2b1d20 : Color.WHITE);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(16));
        shape.setColor(main ? Color.WHITE : 0xff54486f);
        b.setBackground(shape);
        b.setStateListAnimator(null);
        b.setOnClickListener((View v) -> action.run());
        LinearLayout.LayoutParams at = share > 0
                ? new LinearLayout.LayoutParams(0, dp(62), share)
                : new LinearLayout.LayoutParams(-1, dp(76));
        at.setMargins(dp(6), dp(6), dp(6), dp(6));
        to.addView(b, at);
    }
}
