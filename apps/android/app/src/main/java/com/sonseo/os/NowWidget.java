package com.sonseo.os;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.RectF;
import android.os.Bundle;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The task to do now on the home screen. It reads only what the phone already keeps
 * and is drawn again whenever that changes, so it never asks the server on its own.
 */
public class NowWidget extends AppWidgetProvider {
    /** The same widget, offered in the smaller size. */
    public static class Small extends NowWidget {}

    private static final String ACT = "com.sonseo.os.widget.";
    /** A home screen refuses pictures much larger than itself, all sizes together. */
    private static final double MAX_PIXELS = 2_500_000;

    @Override
    public void onEnabled(Context c) {
        Phone.update(c);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager widgets, int[] ids) {
        draw(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager widgets, int id, Bundle options) {
        draw(c);
    }

    static synchronized void draw(Context c) {
        AppWidgetManager widgets = c.getSystemService(AppWidgetManager.class);
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent again = Phone.pending(c, AlarmReceiver.DRAW);
        long now = Phone.now();
        Face face = null;
        for (Class<?> kind : List.of(NowWidget.class, Small.class)) {
            for (int id : widgets.getAppWidgetIds(new ComponentName(c, kind))) {
                if (face == null) face = Face.of(c, now);
                widgets.updateAppWidget(id, views(c, face, sizes(widgets.getAppWidgetOptions(id), kind), now));
            }
        }
        // Without waking the phone: nobody looks at the home screen of a sleeping one.
        if (face == null) alarms.cancel(again);
        else alarms.setExact(AlarmManager.RTC, Face.next(c, now), again);
    }

    /** The sizes the home screen may show it in, such as a fold's two screens. */
    private static List<SizeF> sizes(Bundle options, Class<?> kind) {
        List<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES, SizeF.class);
        if (sizes != null) sizes = sizes.stream().filter(s -> s.getWidth() >= 40 && s.getHeight() >= 40).distinct().toList();
        return sizes == null || sizes.isEmpty() ? List.of(new SizeF(kind == Small.class ? 176 : 372, 184)) : sizes;
    }

    static RemoteViews views(Context c, Face face, List<SizeF> sizes, long now) {
        double area = 0;
        for (SizeF s : sizes) area += s.getWidth() * s.getHeight();
        float density = (float) Math.min(c.getResources().getDisplayMetrics().density, Math.sqrt(MAX_PIXELS / area));
        Map<SizeF, RemoteViews> all = new HashMap<>();
        for (SizeF s : sizes) all.put(s, view(c, face, s, density, now));
        return all.size() == 1 ? all.values().iterator().next() : new RemoteViews(all);
    }

    private static RemoteViews view(Context c, Face face, SizeF size, float density, long now) {
        Picture picture = new Picture(c, face, size.getWidth(), size.getHeight(), density, now);
        RemoteViews views = new RemoteViews(c.getPackageName(), R.layout.widget);
        views.setImageViewBitmap(R.id.picture, picture.bitmap);
        views.setContentDescription(android.R.id.background,
                String.join(", ", List.of(face.note(), face.title(), face.line()).stream().filter(s -> !s.isEmpty()).toList()));
        views.setOnClickPendingIntent(android.R.id.background, tap(c, face, face.tap()));
        button(c, views, R.id.main, picture.main, face, face.main());
        button(c, views, R.id.other, picture.other, face, face.other());
        return views;
    }

    private static void button(Context c, RemoteViews views, int id, RectF at, Face face, Face.Button button) {
        views.setViewVisibility(id, at == null ? View.GONE : View.VISIBLE);
        if (at == null) return;
        int dp = TypedValue.COMPLEX_UNIT_DIP;
        views.setViewLayoutWidth(id, at.width(), dp);
        views.setViewLayoutHeight(id, at.height(), dp);
        views.setViewLayoutMargin(id, RemoteViews.MARGIN_LEFT, at.left, dp);
        views.setViewLayoutMargin(id, RemoteViews.MARGIN_TOP, at.top, dp);
        views.setContentDescription(id, button.text());
        views.setOnClickPendingIntent(id, tap(c, face, button.act()));
    }

    private static PendingIntent tap(Context c, Face face, String act) {
        Intent open = new Intent(c, MainActivity.class).setAction(ACT + act).putExtra("task", face.task());
        return PendingIntent.getActivity(c, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** What a tap asks of the page, or null when the app was opened another way. */
    static String tapped(Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null || !action.startsWith(ACT)) return null;
        try {
            String task = intent.getStringExtra("task");
            return new JSONObject().put("widget", true).put("act", action.substring(ACT.length()))
                    .put("id", task == null ? "" : task).toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
