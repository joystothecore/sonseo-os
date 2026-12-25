package com.sonseo.os;

import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * One alarm as it is kept on the phone and passed between the parts of the app.
 * The words are filled in when it rings, because the tasks may change before that.
 *
 * @param id    also the id of its notice; tasks due at the same minute share one
 * @param tasks ids of the tasks, the one to do first in front; empty for a timer
 * @param head  title of the notice
 * @param body  second line of the notice
 * @param title the first task
 * @param note  line above the task on the full screen
 * @param at    when it rings
 * @param due   when the tasks start
 * @param again true when it already rang once and was ignored
 */
record Alarm(int id, String level, List<String> tasks, String head, String body, String title,
        String note, long at, long due, boolean again) {
    static final String SONG = "song";
    static final String SOUND = "sound";
    static final String POPUP = "popup";
    static final String NONE = "none";

    static Alarm of(int id, List<String> tasks, long at, long due) {
        return new Alarm(id, NONE, tasks, "", "", "", "", at, due, false);
    }

    static Alarm notice(int id, String level, String head, String body, long at) {
        return new Alarm(id, level, List.of(), head, body, head, "", at, at, false);
    }

    Alarm later(long when, boolean repeated) {
        return new Alarm(id, level, tasks, head, body, title, note, when, due, repeated);
    }

    String toJson() {
        try {
            return new JSONObject().put("id", id).put("level", level).put("tasks", new JSONArray(tasks))
                    .put("head", head).put("body", body).put("title", title).put("note", note)
                    .put("at", at).put("due", due).put("again", again).toString();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static Alarm fromJson(String json) {
        try {
            JSONObject o = new JSONObject(json);
            JSONArray ids = o.getJSONArray("tasks");
            List<String> tasks = new ArrayList<>();
            for (int i = 0; i < ids.length(); i++) tasks.add(ids.getString(i));
            return new Alarm(o.getInt("id"), o.getString("level"), tasks, o.getString("head"),
                    o.getString("body"), o.getString("title"), o.getString("note"), o.getLong("at"),
                    o.getLong("due"), o.getBoolean("again"));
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
