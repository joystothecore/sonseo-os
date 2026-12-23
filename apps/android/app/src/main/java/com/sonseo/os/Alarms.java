package com.sonseo.os;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/** Sets alarms on the phone itself, so they ring without a network or an open app. */
final class Alarms {
    static final long SNOOZE_MS = 10 * 60_000;

    private Alarms() {}

    private static SharedPreferences store(Context c) {
        return c.getSharedPreferences("alarms", Context.MODE_PRIVATE);
    }

    static void set(Context c, Alarm a) {
        store(c).edit().putString(String.valueOf(a.id()), a.toJson()).commit();
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE);
        PendingIntent ring = PendingIntent.getBroadcast(c, a.id(),
                a.put(new Intent(c, AlarmReceiver.class).setAction(AlarmReceiver.RING)),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        c.getSystemService(AlarmManager.class)
                .setAlarmClock(new AlarmManager.AlarmClockInfo(a.at(), open), ring);
    }

    static void forget(Context c, Alarm a) {
        store(c).edit().remove(String.valueOf(a.id())).commit();
    }

    /** The phone drops every alarm when it restarts. */
    static void restore(Context c) {
        for (Object value : store(c).getAll().values()) {
            Alarm a = Alarm.fromJson((String) value);
            if (a == null) continue;
            if (a.at() > System.currentTimeMillis()) set(c, a);
            else forget(c, a);
        }
    }
}
