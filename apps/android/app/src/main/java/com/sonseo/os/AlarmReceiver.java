package com.sonseo.os;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class AlarmReceiver extends BroadcastReceiver {
    static final String RING = "com.sonseo.os.RING";
    static final String SYNC = "com.sonseo.os.SYNC";
    static final String DRAW = "com.sonseo.os.DRAW";
    static final String SNOOZE = "com.sonseo.os.SNOOZE";
    static final String OFF = "com.sonseo.os.OFF";

    @Override
    public void onReceive(Context c, Intent intent) {
        Alarm a = Alarm.from(intent);
        switch (String.valueOf(intent.getAction())) {
            case SYNC -> {
                PendingResult result = goAsync();
                Sync.start(c.getApplicationContext(), result == null ? () -> { } : result::finish);
            }
            case DRAW -> NowWidget.draw(c);
            case SNOOZE -> {
                if (a != null) snooze(c, a);
            }
            case OFF -> {
                if (a != null) stop(c, a);
            }
            case Updater.RESULT -> Updater.result(c, intent);
            case Intent.ACTION_MY_PACKAGE_REPLACED -> {
                Updater.replaced(c);
                Phone.ring(c);
            }
            // The time has come, or the phone restarted and dropped every alarm.
            default -> Phone.ring(c);
        }
    }

    static void show(Context c, Alarm a) {
        if (a.level().equals(Alarm.SONG)) {
            c.startForegroundService(a.put(new Intent(c, RingService.class)));
        } else {
            Notices.manager(c).notify(a.id(), Notices.build(c, a, false));
        }
        Phone.shown(c, a, true);
    }

    static void snooze(Context c, Alarm a) {
        stop(c, a);
        Phone.snooze(c, a, false);
    }

    static void stop(Context c, Alarm a) {
        RingService.stop(c, a);
        Notices.manager(c).cancel(a.id());
        Phone.shown(c, a, false);
    }
}
