package com.sonseo.os;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationAttributes;
import android.os.VibrationEffect;
import android.os.Vibrator;

/** Plays the song for a minute. Left alone, it rings once more ten minutes later. */
public class RingService extends Service {
    private static final long RING_MS = 60_000;
    /** The alarm ringing now, and the screen to close when it stops. */
    static Alarm ringing;
    static Runnable onStop;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private PowerManager.WakeLock lock;

    static void stop(Context c, Alarm a) {
        if (ringing != null && ringing.id() == a.id()) c.stopService(new Intent(c, RingService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Alarm a = Alarm.from(intent);
        if (a == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Alarm before = ringing;
        ringing = a;
        Notices.manager(this);
        startForeground(a.id(), Notices.build(this, a, true),
                ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED);
        // Two songs at once would talk over each other; the earlier one counts as ignored.
        if (before != null && before.id() != a.id()) {
            if (!before.again()) Phone.snooze(this, before, true);
            Notices.manager(this).notify(before.id(), Notices.missed(this, before));
        }
        if (lock == null) {
            lock = getSystemService(PowerManager.class)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonseo:ring");
            lock.setReferenceCounted(false);
        }
        lock.acquire(RING_MS + 5_000);
        if (before == null) play();
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::ignored, RING_MS);
        return START_NOT_STICKY;
    }

    private void play() {
        player = Song.play(this);
        getSystemService(Vibrator.class).vibrate(
                VibrationEffect.createWaveform(new long[] {0, 600, 900}, 0),
                VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
    }

    private void ignored() {
        Alarm a = ringing;
        if (a != null) {
            if (!a.again()) Phone.snooze(this, a, true);
            stopForeground(STOP_FOREGROUND_REMOVE);
            Notices.manager(this).notify(a.id(), Notices.missed(this, a));
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (player != null) player.release();
        getSystemService(Vibrator.class).cancel();
        if (lock != null && lock.isHeld()) lock.release();
        ringing = null;
        if (onStop != null) onStop.run();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
