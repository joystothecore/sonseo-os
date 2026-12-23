package com.sonseo.os;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;

import java.util.ArrayList;
import java.util.List;

/** Plays the alarm song: the chosen one, else the phone's own alarm. */
final class Song {
    private Song() {}

    static MediaPlayer play(Context c) {
        List<Uri> songs = new ArrayList<>();
        String own = Phone.store(c).getString("song", "");
        if (Phone.settings(c).optBoolean("own") && !own.isEmpty()) songs.add(Uri.parse(own));
        for (int type : new int[] {RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE}) {
            songs.add(RingtoneManager.getActualDefaultRingtoneUri(c, type));
        }
        for (Uri uri : songs) {
            if (uri == null) continue;
            MediaPlayer p = new MediaPlayer();
            try {
                p.setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
                p.setDataSource(c, uri);
                p.setLooping(true);
                p.prepare();
                p.start();
                return p;
            } catch (Exception e) {
                p.release(); // The song was deleted or can't be read.
            }
        }
        return null;
    }
}
