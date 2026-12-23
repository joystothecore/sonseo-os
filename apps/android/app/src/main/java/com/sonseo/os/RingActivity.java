package com.sonseo.os;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;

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

        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setGravity(Gravity.CENTER);
        String time = DateTimeFormatter.ofPattern("HH:mm")
                .format(Instant.ofEpochMilli(alarm.at()).atZone(ZoneId.systemDefault()));
        words.addView(text(time, 64, true));
        words.addView(text(alarm.title(), 28, true));
        words.addView(text("시작해 볼까요?", 17, false));
        page.addView(words, new LinearLayout.LayoutParams(-1, 0, 1));

        // Lying on its side the phone is too low for three rows.
        var screen = getResources().getConfiguration();
        boolean low = screen.screenHeightDp < 480 && screen.screenWidthDp >= 480;
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(low ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        button(buttons, low, "실행하기", true, () -> {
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
        button(buttons, low, "10분 뒤 다시", false, () -> AlarmReceiver.snooze(this, alarm));
        button(buttons, low, "알람 끄기", false, () -> AlarmReceiver.stop(this, alarm));
        page.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
        setContentView(page);
    }

    private void start() {
        startActivity(alarm.put(new Intent(this, MainActivity.class)));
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

    private void button(LinearLayout row, boolean low, String label, boolean main, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(main ? 19 : 17);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(main ? 0xff2b1d20 : Color.WHITE);
        GradientDrawable shape = new GradientDrawable();
        shape.setCornerRadius(dp(16));
        shape.setColor(main ? 0xfffafafc : 0x24ffffff);
        b.setBackground(shape);
        b.setStateListAnimator(null);
        b.setOnClickListener((View v) -> action.run());
        LinearLayout.LayoutParams at = low
                ? new LinearLayout.LayoutParams(0, dp(56), 1)
                : new LinearLayout.LayoutParams(-1, dp(60));
        at.setMargins(low ? dp(5) : 0, dp(6), low ? dp(5) : 0, dp(6));
        row.addView(b, at);
    }
}
