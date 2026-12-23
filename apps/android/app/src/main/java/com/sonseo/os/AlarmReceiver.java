package com.sonseo.os;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class AlarmReceiver extends BroadcastReceiver {
    static final String RING = "com.sonseo.os.RING";
    static final String SNOOZE = "com.sonseo.os.SNOOZE";
    static final String OFF = "com.sonseo.os.OFF";

    @Override
    public void onReceive(Context c, Intent intent) {
        Alarm a = Alarm.from(intent);
        String action = String.valueOf(intent.getAction());
        if (a == null) {
            Alarms.restore(c);
            return;
        }
        switch (action) {
            case RING -> {
                Alarms.forget(c, a);
                if (a.level().equals(Alarm.SONG)) {
                    c.startForegroundService(a.put(new Intent(c, RingService.class)));
                } else {
                    Notices.manager(c).notify(a.id(), Notices.build(c, a, false));
                }
            }
            case SNOOZE -> snooze(c, a);
            case OFF -> stop(c, a);
            default -> { }
        }
    }

    static void snooze(Context c, Alarm a) {
        stop(c, a);
        Alarms.set(c, a.later(System.currentTimeMillis() + Alarms.SNOOZE_MS, false));
    }

    static void stop(Context c, Alarm a) {
        RingService.stop(c, a);
        Notices.manager(c).cancel(a.id());
    }
}
