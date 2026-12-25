package com.sonseo.os;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;

/** The notification for each level. */
final class Notices {
    private static final String MISSED = "missed";
    private static final String TIMER = "timer";

    private Notices() {}

    static NotificationManager manager(Context c) {
        NotificationManager m = c.getSystemService(NotificationManager.class);
        // High importance is what makes a notice pop up, with or without a sound.
        channel(m, Alarm.SONG, "알람 노래", false, NotificationManager.IMPORTANCE_HIGH);
        channel(m, Alarm.SOUND, "알림음", true, NotificationManager.IMPORTANCE_HIGH);
        channel(m, Alarm.POPUP, "팝업만", false, NotificationManager.IMPORTANCE_HIGH);
        channel(m, TIMER, "타이머 끝", true, NotificationManager.IMPORTANCE_HIGH);
        channel(m, MISSED, "지나간 알람", false, NotificationManager.IMPORTANCE_LOW);
        return m;
    }

    private static void channel(NotificationManager m, String id, String name, boolean sound,
            int importance) {
        NotificationChannel ch = new NotificationChannel(id, name, importance);
        if (!sound) ch.setSound(null, null);
        ch.enableVibration(sound);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        m.createNotificationChannel(ch);
    }

    /** Opens the app; "go" also starts the task's timer. */
    static Intent open(Context c, Alarm a, String act) {
        return a.put(new Intent(c, MainActivity.class).setAction(act));
    }

    private static PendingIntent activity(Context c, Alarm a, Intent intent) {
        return PendingIntent.getActivity(c, a.id(), intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent action(Context c, Alarm a, String action) {
        return PendingIntent.getBroadcast(c, a.id(),
                a.put(new Intent(c, AlarmReceiver.class).setAction(action)),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static Notification build(Context c, Alarm a, boolean ringing) {
        return builder(c, a, a.id() == Phone.BELL && a.level().equals(Alarm.SOUND) ? TIMER : a.level(), ringing).build();
    }

    /** What stays in the list, without popping up, after a song nobody answered. */
    static Notification missed(Context c, Alarm a) {
        return builder(c, a, MISSED, false).build();
    }

    private static Notification.Builder builder(Context c, Alarm a, String channel, boolean ringing) {
        Notification.Builder b = new Notification.Builder(c, channel)
                .setSmallIcon(R.drawable.bell)
                .setColor(c.getColor(R.color.plum))
                .setContentTitle(a.head())
                .setContentText(a.body())
                .setStyle(new Notification.BigTextStyle().bigText(a.body()))
                .setContentIntent(activity(c, a, open(c, a, "open")))
                .setAutoCancel(true)
                .setShowWhen(true)
                .setWhen(Phone.now());
        if (!a.tasks().isEmpty()) {
            b.addAction(button(c, "실행하기", activity(c, a, open(c, a, "go"))))
                    .addAction(button(c, "10분 뒤 다시", action(c, a, AlarmReceiver.SNOOZE)));
        }
        if (ringing) {
            PendingIntent off = action(c, a, AlarmReceiver.OFF);
            b.setCategory(Notification.CATEGORY_ALARM)
                    .setOngoing(true)
                    .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                    .setFullScreenIntent(activity(c, a, a.put(new Intent(c, RingActivity.class))), true)
                    .setDeleteIntent(off)
                    .addAction(button(c, "끄기", off));
        } else {
            b.setCategory(Notification.CATEGORY_REMINDER);
        }
        return b;
    }

    private static Notification.Action button(Context c, String text, PendingIntent intent) {
        return new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.bell), text, intent)
                .build();
    }
}
