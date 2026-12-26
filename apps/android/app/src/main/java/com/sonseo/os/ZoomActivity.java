package com.sonseo.os;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.util.SizeF;
import android.view.Gravity;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.SeekBar;
import android.widget.TextView;

/**
 * How large the contents of one widget are. The home screen opens it when the owner
 * holds the widget and picks its settings; the widget follows when the bar is let go.
 */
public class ZoomActivity extends Activity {
    static final int LEAST = 70;
    static final int MOST = 150;
    static final int STEP = 5;
    private int id;
    private SizeF size;
    private FrameLayout sample;
    private TextView label;
    private SeekBar bar;
    private boolean held;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        AppWidgetManager widgets = getSystemService(AppWidgetManager.class);
        var info = widgets.getAppWidgetInfo(id);
        if (info == null) {
            finish();
            return;
        }
        // Already in place either way: going back must not take the widget away.
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        boolean small = info.provider.getClassName().equals(NowWidget.Small.class.getName());
        size = NowWidget.sizes(widgets.getAppWidgetOptions(id), small ? NowWidget.Small.class : NowWidget.class).get(0);

        float dp = getResources().getDisplayMetrics().density;
        int gap = Math.round(24 * dp);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        page.setOnApplyWindowInsetsListener((v, insets) -> {
            var bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            v.setPadding(bars.left + gap, bars.top + gap, bars.right + gap, bars.bottom + gap);
            return WindowInsets.CONSUMED;
        });
        Typeface font = getResources().getFont(R.font.title);
        page.addView(text(font, 24, "위젯 내용 크기", 0xffeae2ee));

        sample = new FrameLayout(this);
        float room = Math.min(getResources().getDisplayMetrics().widthPixels - 2 * gap, 420 * dp);
        float shrink = Math.min(room / size.getWidth(), 260 * dp / size.getHeight());
        LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(
                Math.round(size.getWidth() * shrink), Math.round(size.getHeight() * shrink));
        place.topMargin = place.bottomMargin = gap;
        page.addView(sample, place);

        label = text(font, 20, "", 0xffd5a6ff);
        page.addView(label);
        bar = new SeekBar(this);
        bar.setMax((MOST - LEAST) / STEP);
        bar.setContentDescription("위젯 내용 크기");
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar b, int at, boolean byHand) {
                show();
                if (!held) keep();
            }

            @Override
            public void onStartTrackingTouch(SeekBar b) {
                held = true;
            }

            @Override
            public void onStopTrackingTouch(SeekBar b) {
                held = false;
                keep();
            }
        });
        LinearLayout.LayoutParams wide = new LinearLayout.LayoutParams(Math.round(room), Math.round(56 * dp));
        page.addView(bar, wide);
        page.addView(text(font, 14, "많이 키우면 둘째 버튼이나 작은 글이 빠질 수 있어요", 0xffcbbbdd));

        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER);
        row.addView(button(font, "처음 크기로", () -> bar.setProgress((100 - LEAST) / STEP)));
        row.addView(button(font, "다 됐어요", this::finish));
        LinearLayout.LayoutParams below = new LinearLayout.LayoutParams(-1, -2);
        below.topMargin = gap;
        page.addView(row, below);
        setContentView(page);

        bar.setProgress((Math.round(NowWidget.zoom(this, id) * 100) - LEAST) / STEP);
        show();
    }

    private TextView text(Typeface font, int size, String words, int color) {
        TextView v = new TextView(this);
        v.setTypeface(font);
        v.setTextSize(size);
        v.setTextColor(color);
        v.setText(words);
        v.setGravity(Gravity.CENTER);
        return v;
    }

    private Button button(Typeface font, String words, Runnable press) {
        Button b = new Button(this);
        b.setTypeface(font);
        b.setTextSize(17);
        b.setText(words);
        b.setOnClickListener(v -> press.run());
        return b;
    }

    private void show() {
        int percent = LEAST + bar.getProgress() * STEP;
        label.setText(percent + "%");
        bar.setStateDescription(percent + "%");
        long now = Phone.now();
        sample.removeAllViews();
        // Without its taps: here it is only looked at.
        var picture = new Picture(this, Face.of(this, now), size, percent / 100f,
                sample.getLayoutParams().width / size.getWidth(), now);
        var image = new ImageView(this);
        image.setImageBitmap(picture.bitmap);
        image.setScaleType(ImageView.ScaleType.FIT_XY);
        image.setBackgroundResource(R.drawable.widget_ground);
        image.setClipToOutline(true);
        image.setForeground(getDrawable(R.drawable.widget_frame));
        sample.addView(image, new FrameLayout.LayoutParams(-1, -1));
    }

    private void keep() {
        int percent = LEAST + bar.getProgress() * STEP;
        if (percent != Math.round(NowWidget.zoom(this, id) * 100)) NowWidget.zoom(this, id, percent);
    }
}
