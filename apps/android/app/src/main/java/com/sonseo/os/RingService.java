package com.sonseo.os;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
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
        // Two songs at once would talk over each other; the earlier one stays in the list.
        if (before != null && before.id() != a.id()) {
            Notices.manager(this).notify(before.id(), Notices.missed(this, before));
        }
        if (lock == null) {
            lock = getSystemService(PowerManager.class)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sonseo:ring");
            lock.setReferenceCounted(false);
        }
        lock.acquire(RING_MS + 5_000);
        if (player == null) play();
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::ignored, RING_MS);
        return START_NOT_STICKY;
    }

    private void play() {
        AudioAttributes alarm = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        for (int type : new int[] {RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE}) {
            Uri uri = RingtoneManager.getActualDefaultRingtoneUri(this, type);
            if (uri == null) continue;
            MediaPlayer p = new MediaPlayer();
            try {
                p.setAudioAttributes(alarm);
                p.setDataSource(this, uri);
                p.setLooping(true);
                p.prepare();
                p.start();
                player = p;
                break;
            } catch (Exception e) {
                p.release();
            }
        }
        getSystemService(Vibrator.class).vibrate(
                VibrationEffect.createWaveform(new long[] {0, 600, 900}, 0),
                VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM));
    }

    private void ignored() {
        Alarm a = ringing;
        if (a != null) {
            if (!a.again()) Alarms.set(this, a.later(System.currentTimeMillis() + Alarms.SNOOZE_MS, true));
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
