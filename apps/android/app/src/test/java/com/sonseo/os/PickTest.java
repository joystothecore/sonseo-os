package com.sonseo.os;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.junit.Assert.assertEquals;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;

/** The page runs the same cases in apps/web/test/widget-pick.test.mjs. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class PickTest {
    private static Set<String> set(JSONObject o, String key) {
        Set<String> out = new HashSet<>();
        JSONArray list = o.optJSONArray(key);
        for (int i = 0; list != null && i < list.length(); i++) out.add(list.optString(i));
        return out;
    }

    @Test
    public void choosesWhatThePageChooses() throws Exception {
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(Path.of("../../web/test/pick-cases.json")), UTF_8));
        for (int i = 0; i < cases.length(); i++) {
            JSONObject o = cases.getJSONObject(i);
            JSONArray rows = new JSONArray();
            JSONArray tasks = o.getJSONArray("tasks");
            for (int n = 0; n < tasks.length(); n++) {
                JSONArray t = tasks.getJSONArray(n);
                JSONObject row = t.length() > 4 ? t.getJSONObject(4) : new JSONObject();
                if (!row.has("id")) row.put("id", t.getString(0));
                rows.put(row.put("title", t.getString(0)).put("dueDate", t.getString(1))
                        .put("dueTime", t.getString(2).isEmpty() ? JSONObject.NULL : t.getString(2))
                        .put("rank", t.getInt(3)));
            }
            int dayStart = o.optInt("dayStart");
            JSONObject now = new JSONObject().put("state", new JSONObject().put("day_start", dayStart));
            Pick pick = Pick.from(Pick.rows(rows), new Pick.When(Phone.today(now, PhoneTest.at(o.getString("now"))),
                    o.getString("now"), dayStart, set(o, "rest"), set(o, "checked"), set(o, "pass"),
                    o.optString("last"), o.optString("run")));
            String why = o.getString("why");
            assertEquals(why, o.isNull("expect") ? null : o.getString("expect"), pick.task() == null ? null : pick.task().id());
            assertEquals(why, o.getInt("left"), pick.left());
        }
    }
}
