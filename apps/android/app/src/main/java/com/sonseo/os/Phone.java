package com.sonseo.os;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.LongSupplier;

/**
 * What the phone remembers between openings: the tasks as last seen, the settings and
 * the alarms still to come. Only the next alarm is set on the phone; the rest follow
 * from the tasks each time something changes.
 */
final class Phone {
    static final long MINUTE = 60_000;
    static final long SNOOZE_MS = 10 * MINUTE;
    /** Ids below any minute a task can be due in. */
    static final int TEST = 1;
    static final int BELL = 2;
    static final int UPDATED = 3;
    /** An alarm missed while the phone was off still rings when it is this recent. */
    private static final long LATE_MS = 10 * MINUTE;
    private static final long SYNC_MS = 15 * MINUTE;
    static final String REST = "rest";
    private static final long KEEP_MS = 3 * 24 * 60 * MINUTE;
    static final ZoneId ZONE = ZoneId.of("Asia/Seoul");
    private static final DateTimeFormatter HOUR = DateTimeFormatter.ofPattern("HH:mm");
    private static final List<String> LEVELS =
            List.of(Alarm.SONG, Alarm.SOUND, Alarm.POPUP, Alarm.NONE);

    private record Task(String id, String title, long due, int rank, boolean star) {
        String key() {
            return id + "@" + due;
        }
    }

    /** Moved by the tests. */
    static LongSupplier clock = System::currentTimeMillis;

    private Phone() {}

    static long now() {
        return clock.getAsLong();
    }

    static SharedPreferences store(Context c) {
        return c.getSharedPreferences("phone", Context.MODE_PRIVATE);
    }

    static JSONObject object(Context c, String key) {
        try {
            return new JSONObject(store(c).getString(key, "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private static List<String> names(JSONObject o) {
        List<String> out = new ArrayList<>();
        o.keys().forEachRemaining(out::add);
        return out;
    }

    static JSONArray array(Context c, String key) {
        try {
            return new JSONArray(store(c).getString(key, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    static String hour(long at) {
        return HOUR.format(Instant.ofEpochMilli(at).atZone(ZONE));
    }

    // Settings

    static JSONObject settings(Context c) {
        JSONObject saved = object(c, "settings");
        JSONObject levels = saved.optJSONObject("levels");
        try {
            JSONObject all = new JSONObject();
            String[] usual = {Alarm.NONE, Alarm.SONG, Alarm.SOUND, Alarm.POPUP};
            for (int rank = 0; rank < usual.length; rank++) {
                String level = levels == null ? "" : levels.optString(String.valueOf(rank));
                all.put(String.valueOf(rank), LEVELS.contains(level) ? level : usual[rank]);
            }
            int before = saved.optInt("before");
            return new JSONObject().put("on", saved.optBoolean("on", true)).put("levels", all)
                    .put("before", before == 10 || before == 30 ? before : 0)
                    .put("own", saved.optBoolean("own"));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static synchronized void save(Context c, String json) {
        store(c).edit().putString("settings", json).commit();
        update(c);
    }

    // Tasks

    /** The app's own view, newer than anything read from the server before it. */
    static synchronized void push(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            SharedPreferences.Editor edit = store(c).edit();
            edit.putString("tasks", o.getJSONArray("tasks").toString())
                    .putString("checked", o.getJSONArray("checked").toString())
                    .putString("timer", timer(o).toString())
                    .putString("plant", o.optString("plant"))
                    .putLong("plantUntil", o.optLong("until"))
                    .putLong("pushed", now())
                    // A page from before the widget sends only a part of the tasks.
                    .putLong("fresh", o.has("dayStart") ? now() : 0)
                    .putBoolean("signedOut", false)
                    .putInt("dayStart", o.optInt("dayStart"))
                    .putString("pass", String.valueOf(o.optJSONArray("pass")));
            String today = o.optString("today");
            if (!o.isNull("events")) edit.putString("events", o.getJSONArray("events").toString());
            if (!o.isNull("seen")) edit.putString("seen", o.getString("seen"));
            if (!o.isNull("done")) edit.putInt("done", o.getInt("done")).putString("doneDay", today);
            Set<String> rest = restDays(c);
            JSONArray days = o.optJSONArray("rest");
            for (int i = 0; days != null && i < days.length(); i++) rest.add(days.getString(i));
            if (!o.isNull("mode")) {
                String mode = o.getString("mode");
                energy(edit, rest, today, mode, o.optLong("until"));
                edit.putLong("energyPushed", now());
            }
            edit.putStringSet("rest", rest).commit();
        } catch (JSONException e) {
            return;
        }
        update(c);
    }

    /** What the server says. Dropped when the app itself changed something meanwhile. */
    static synchronized void fetched(Context c, JSONObject tasks, JSONObject now, JSONObject day, long asked) {
        SharedPreferences.Editor edit = store(c).edit().putLong("synced", asked);
        if (day != null && store(c).getLong("energyPushed", 0) < asked - 30_000) {
            Set<String> rest = restDays(c);
            // The server calls a day of rest "recovery".
            JSONObject cycle = day.optJSONObject("cycle");
            String mode = cycle == null ? "normal" : cycle.optString("energy_mode");
            String date = day.optString("kst_date");
            energy(edit, rest, date, mode.equals("recovery") ? REST : mode, dayEnd(date, dayStart(now)));
            edit.putStringSet("rest", rest);
        }
        JSONArray rows = tasks == null || tasks.optBoolean("degraded") ? null : tasks.optJSONArray("tasks");
        if (rows != null) edit.putLong("fresh", asked).putBoolean("signedOut", false);
        if (store(c).getLong("pushed", 0) < asked - 30_000) {
            if (rows != null) edit.putString("tasks", rows.toString());
            JSONObject state = now == null ? null : now.optJSONObject("state");
            if (state != null) {
                String today = today(now, asked);
                edit.putString("timer", timer(state).toString())
                        .putInt("dayStart", state.optInt("day_start"))
                        .putInt("done", done(now, today)).putString("doneDay", today)
                        .putString("seen", state.optLong("seen") == 0 ? "" : today(now, state.optLong("seen")));
            }
        }
        edit.commit();
        update(c);
    }

    /** The date the owner's day belongs to; it can begin later than midnight. */
    static String today(JSONObject now, long at) {
        return Instant.ofEpochMilli(at - dayStart(now)).atZone(ZONE).toLocalDate().toString();
    }

    private static long dayStart(JSONObject now) {
        JSONObject state = now == null ? null : now.optJSONObject("state");
        return state == null ? 0 : state.optInt("day_start") * MINUTE;
    }

    /** The end of the owner's day, or 0 when there is no such date. */
    static long dayEnd(String date, long dayStart) {
        try {
            return LocalDate.parse(date).plusDays(1).atStartOfDay(ZONE).toInstant().toEpochMilli() + dayStart;
        } catch (DateTimeParseException e) {
            return 0;
        }
    }

    private static void energy(SharedPreferences.Editor edit, Set<String> rest, String date, String mode, long until) {
        edit.putString("energy", mode).putLong("energyUntil", until);
        if (mode.equals(REST)) rest.add(date);
        else rest.remove(date);
    }

    /** "normal", "low" or "rest" at a moment; every day starts out normal. */
    static String energy(Context c, long at) {
        return at < store(c).getLong("energyUntil", 0) ? store(c).getString("energy", "normal") : "normal";
    }

    /** A copy, without the days too old to matter. */
    private static Set<String> restDays(Context c) {
        Set<String> days = new HashSet<>(store(c).getStringSet("rest", Set.of()));
        String old = Instant.ofEpochMilli(now()).atZone(ZONE).toLocalDate().minusDays(30).toString();
        days.removeIf(d -> d.compareTo(old) < 0);
        return days;
    }

    private static int done(JSONObject now, String today) {
        JSONArray days = now.optJSONArray("days");
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject d = days.optJSONObject(i);
            if (d != null && d.optString("day").equals(today)) return d.optInt("done");
        }
        return 0;
    }

    /** The login ran out: until the app is opened, nothing newer can be read. */
    static synchronized void signedOut(Context c) {
        store(c).edit().putBoolean("signedOut", true).commit();
    }

    /** On a day of rest nothing makes a sound; what would have rung only pops up. */
    private static String quiet(Context c, String level, long at) {
        boolean loud = level.equals(Alarm.SONG) || level.equals(Alarm.SOUND);
        return loud && energy(c, at).equals(REST) ? Alarm.POPUP : level;
    }

    private static JSONObject timer(JSONObject state) {
        JSONObject t = state.optJSONObject("timer");
        return t == null ? new JSONObject() : t;
    }

    private static List<Task> tasks(Context c) {
        List<String> checked = new ArrayList<>();
        JSONArray marks = array(c, "checked");
        for (int i = 0; i < marks.length(); i++) checked.add(marks.optString(i));
        List<Task> out = new ArrayList<>();
        JSONArray rows = array(c, "tasks");
        for (int i = 0; i < rows.length(); i++) {
            JSONObject o = rows.optJSONObject(i);
            if (o == null || o.isNull("dueDate") || o.isNull("dueTime") || !o.isNull("parentId")
                    || o.optBoolean("archived") || checked.contains(o.optString("id"))) continue;
            try {
                long due = LocalDateTime.parse(o.optString("dueDate") + "T" + o.optString("dueTime"))
                        .atZone(ZONE).toInstant().toEpochMilli();
                int rank = o.optInt("rank");
                out.add(new Task(o.optString("id"), o.optString("title"), due,
                        rank >= 1 && rank <= 3 ? rank : 0, o.optBoolean("starred")));
            } catch (DateTimeParseException e) {
                // No real date, such as "unscheduled".
            }
        }
        return out;
    }

    private static boolean running(JSONObject timer, String id, long now) {
        JSONObject run = timer.optJSONObject("run");
        if (run == null || !run.optString("id").equals(id)) return false;
        return run.optLong("hz") > 0 || run.optLong("end") == 0 || run.optLong("end") > now;
    }

    /** Tasks due at the same minute, not rung yet, by the time they ring. */
    private static List<Alarm> groups(Context c) {
        long before = settings(c).optInt("before") * MINUTE;
        JSONObject rung = object(c, "rung");
        TreeMap<Long, List<String>> byDue = new TreeMap<>();
        for (Task t : tasks(c)) {
            if (!rung.has(t.key())) byDue.computeIfAbsent(t.due(), k -> new ArrayList<>()).add(t.id());
        }
        List<Alarm> out = new ArrayList<>();
        byDue.forEach((due, ids) ->
                out.add(Alarm.of((int) (due / MINUTE), ids, due - before, due)));
        return out;
    }

    /** The alarm as it should ring now, or null when nothing in it needs one any more. */
    private static Alarm resolve(Context c, Alarm a, long now) {
        JSONObject set = settings(c);
        if (!set.optBoolean("on")) return null;
        JSONObject levels = set.optJSONObject("levels");
        JSONObject timer = object(c, "timer");
        List<Task> left = new ArrayList<>();
        for (Task t : tasks(c)) {
            if (a.tasks().contains(t.id()) && t.due() == a.due() && !running(timer, t.id(), now)
                    && !level(levels, t).equals(Alarm.NONE)) left.add(t);
        }
        if (left.isEmpty()) return null;
        left.sort(Comparator.comparingInt((Task t) -> LEVELS.indexOf(level(levels, t)))
                .thenComparingInt(t -> t.rank() == 0 ? 9 : t.rank())
                .thenComparing(t -> !t.star()));
        Task first = left.get(0);
        int n = left.size();
        long minutes = Math.round((a.due() - now) / (double) MINUTE);
        String many = hour(a.due()) + " 할 일 " + n + "개";
        String rank = first.rank() == 0 ? "순위 없음" : first.rank() + "순위";
        return new Alarm(a.id(), quiet(c, level(levels, first), now), left.stream().map(Task::id).toList(),
                n > 1 ? many : first.title(),
                n > 1 ? "먼저 하나만 해요. " + first.title()
                        : minutes > 0 ? minutes + "분 뒤 " + hour(a.due()) + "에 시작해요"
                        : "지금 " + hour(now) + ", 시작해 볼까요?",
                first.title(),
                n > 1 ? many + ", 먼저 하나만" : minutes > 0 ? minutes + "분 뒤 시작, " + rank : rank,
                a.at(), a.due(), a.again());
    }

    private static String level(JSONObject levels, Task t) {
        return levels.optString(String.valueOf(t.rank()));
    }

    private static Alarm bell(Context c, String head, String body, long at) {
        return Alarm.notice(BELL, quiet(c, Alarm.SOUND, at), head, body, at);
    }

    /** The end of the timer that is counting down, whichever it is. */
    private static Alarm bell(Context c, long now) {
        JSONObject timer = object(c, "timer");
        JSONObject run = timer.optJSONObject("run");
        if (run != null && run.optLong("hz") == 0 && run.optLong("end") > now) {
            String title = "타이머가 끝났어요";
            JSONArray rows = array(c, "tasks");
            for (int i = 0; i < rows.length(); i++) {
                JSONObject o = rows.optJSONObject(i);
                if (o != null && o.optString("id").equals(run.optString("id"))) title = o.optString("title");
            }
            return bell(c, title, run.optBoolean("five")
                    ? "5분 해냈어요. 여기서 그만해도 돼요." : "시간이 끝났어요. 다 했는지 알려 주세요.", run.optLong("end"));
        }
        JSONObject rest = timer.optJSONObject("aft");
        if (rest != null && rest.optLong("end") > now) {
            return bell(c, "다 쉬었어요", "쉬는 시간이 끝났어요.", rest.optLong("end"));
        }
        JSONObject play = timer.optJSONObject("play");
        if (play != null && play.optLong("end") > now) {
            return bell(c, play.optString("t"), "노는 시간이 끝났어요.", play.optLong("end"));
        }
        return null;
    }

    // Alarms

    private static List<Alarm> waiting(Context c) {
        List<Alarm> out = new ArrayList<>();
        JSONArray rows = array(c, "waiting");
        for (int i = 0; i < rows.length(); i++) {
            Alarm a = Alarm.fromJson(rows.optString(i));
            if (a != null) out.add(a);
        }
        return out;
    }

    private static void keepWaiting(Context c, List<Alarm> list) {
        JSONArray rows = new JSONArray();
        for (Alarm a : list) rows.put(a.toJson());
        store(c).edit().putString("waiting", rows.toString()).commit();
    }

    /** Rings again in ten minutes. */
    static synchronized void snooze(Context c, Alarm a, boolean again) {
        List<Alarm> list = waiting(c);
        list.removeIf(w -> w.id() == a.id());
        list.add(a.later(now() + SNOOZE_MS, again));
        keepWaiting(c, list);
        update(c);
    }

    /** Remembers which notices are out, so they can be taken back. */
    static synchronized void shown(Context c, Alarm a, boolean out) {
        JSONObject all = object(c, "shown");
        try {
            if (out) all.put(String.valueOf(a.id()), a.toJson());
            else all.remove(String.valueOf(a.id()));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        store(c).edit().putString("shown", all.toString()).commit();
    }

    /** Sets the next alarm after anything changed. */
    static synchronized void update(Context c) {
        long now = now();
        NowWidget.draw(c);
        long set = store(c).getLong("next", 0);
        withdraw(c, now);
        // It is ringing this very moment; that ring sets the following one.
        if (set > 0 && set <= now && now - set < MINUTE) return;

        long next = Long.MAX_VALUE;
        for (Alarm a : groups(c)) {
            if (a.at() > now && resolve(c, a, now) != null) {
                next = a.at();
                break;
            }
        }
        for (Alarm a : waiting(c)) {
            if (a.at() > now) next = Math.min(next, a.at());
        }
        Alarm bell = bell(c, now);
        if (bell != null) next = Math.min(next, bell.at());
        store(c).edit().putLong("next", next == Long.MAX_VALUE ? 0 : next)
                .putString("bell", bell == null ? "" : bell.toJson()).commit();

        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent ring = pending(c, AlarmReceiver.RING);
        if (next == Long.MAX_VALUE) {
            alarms.cancel(ring);
        } else {
            PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class),
                    PendingIntent.FLAG_IMMUTABLE);
            alarms.setAlarmClock(new AlarmManager.AlarmClockInfo(next, open), ring);
        }
        // Looks once more a minute before ringing, in case another device changed the task.
        long sync = Math.max(now + 5_000, store(c).getLong("synced", 0) + SYNC_MS);
        if (next != Long.MAX_VALUE && next - MINUTE > now) sync = Math.min(sync, next - MINUTE);
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, sync, pending(c, AlarmReceiver.SYNC));
    }

    static PendingIntent pending(Context c, String action) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, AlarmReceiver.class).setAction(action),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** Takes back the notices of tasks that were finished, moved or started. */
    private static void withdraw(Context c, long now) {
        JSONObject all = object(c, "shown");
        for (String key : names(all)) {
            Alarm a = Alarm.fromJson(all.optString(key));
            if (a == null) continue;
            if (a.tasks().isEmpty()) continue;
            if (resolve(c, a, now) == null) AlarmReceiver.stop(c, a);
            else if (a.due() < now - KEEP_MS) shown(c, a, false);
        }
        List<Alarm> list = waiting(c);
        if (list.removeIf(a -> resolve(c, a, now) == null)) keepWaiting(c, list);
    }

    /** Rings everything that came due since the alarm was set, then sets the next one. */
    static synchronized void ring(Context c) {
        long now = now();
        long since = store(c).getLong("next", 0);
        if (since > 0 && since <= now) {
            List<Alarm> due = new ArrayList<>();
            JSONObject rung = object(c, "rung");
            for (Alarm a : groups(c)) {
                if (a.at() < since || a.at() > now) continue;
                try {
                    for (String id : a.tasks()) rung.put(id + "@" + a.due(), now);
                } catch (JSONException e) {
                    throw new IllegalStateException(e);
                }
                due.add(a);
            }
            for (String key : names(rung)) {
                if (rung.optLong(key) < now - KEEP_MS) rung.remove(key);
            }
            List<Alarm> list = waiting(c);
            for (Alarm a : list) if (a.at() <= now) due.add(a);
            list.removeIf(a -> a.at() <= now);
            keepWaiting(c, list);
            Alarm bell = Alarm.fromJson(store(c).getString("bell", ""));
            store(c).edit().putString("rung", rung.toString()).putLong("next", 0).commit();

            for (Alarm a : due) {
                Alarm fresh = a.at() < now - LATE_MS ? null : resolve(c, a, now);
                if (fresh != null) AlarmReceiver.show(c, fresh);
            }
            // The open app rings its own bell.
            if (bell != null && bell.at() <= now && bell.at() >= now - LATE_MS && !MainActivity.visible) {
                AlarmReceiver.show(c, bell);
            }
        }
        update(c);
    }
}
