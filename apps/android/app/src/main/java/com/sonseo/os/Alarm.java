package com.sonseo.os;

import android.content.Intent;

import org.json.JSONException;
import org.json.JSONObject;

/** One alarm as it is kept on the phone and passed between the parts of the app. */
record Alarm(int id, String level, String title, long at, boolean again) {
    static final String SONG = "song";
    static final String SOUND = "sound";
    static final String POPUP = "popup";

    Alarm later(long when, boolean repeated) {
        return new Alarm(id, level, title, when, repeated);
    }

    String toJson() {
        try {
            return new JSONObject().put("id", id).put("level", level).put("title", title)
                    .put("at", at).put("again", again).toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static Alarm fromJson(String json) {
        try {
            JSONObject o = new JSONObject(json);
            return new Alarm(o.getInt("id"), o.getString("level"), o.getString("title"),
                    o.getLong("at"), o.getBoolean("again"));
        } catch (JSONException | NullPointerException e) {
            return null;
        }
    }

    Intent put(Intent intent) {
        return intent.putExtra("alarm", toJson());
    }

    static Alarm from(Intent intent) {
        return intent == null ? null : fromJson(intent.getStringExtra("alarm"));
    }
}
