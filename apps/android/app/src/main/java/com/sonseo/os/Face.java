package com.sonseo.os;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * What the widget says at a moment.
 *
 * @param note  the small line on top
 * @param stale the line only says how old the list is
 * @param title the big words
 * @param line  a second small line, usually empty
 * @param plant which of the nine drawings of the plant
 * @param task  the id the buttons are about, or empty
 * @param tap   what a tap beside the buttons opens
 */
record Face(String note, boolean stale, String title, String line, int plant, String task,
        Button main, Button other, String tap) {
    record Button(String text, String act) {}

    static final String TODAY = "today";
    static final String RUN = "run";
    static final String GO = "go";
    static final String HATE = "hate";
    static final String FIVE = "five";
    static final String REST = "rest";

    private static final long OLD_MS = 60 * Phone.MINUTE;
    private static final long AWAY_DAYS = 2;
    /** Stages for days with few tasks, as in pixel-plants.js. */
    private static final int[][] FEW = {{0}, {0, 5}, {0, 3, 5}, {0, 2, 4, 5}, {0, 2, 3, 4, 5}};

    private static Face plain(String note, String title, String line, int plant, Button main) {
        return new Face(note, false, title, line, plant, "", main, null, TODAY);
    }

    static Face of(Context c, long now) {
        SharedPreferences store = Phone.store(c);
        long fresh = store.getLong("fresh", 0);
        Face open = plain("", "앱을 한 번 열어 주세요", "", 1, null);
        if (fresh == 0) return open;

        long dayStart = store.getInt("dayStart", 0) * Phone.MINUTE;
        String today = day(now - dayStart);
        JSONObject timer = Phone.object(c, "timer");
        JSONObject run = timer.optJSONObject("run");
        List<Pick.Row> rows = Pick.rows(Phone.array(c, "tasks"));
        Pick pick = Pick.from(rows, new Pick.When(today, Phone.hour(now), (int) (dayStart / Phone.MINUTE),
                store.getStringSet("rest", Set.of()), ids(c, "checked"), ids(c, "pass"),
                timer.isNull("last") ? "" : timer.optString("last"), run == null ? "" : run.optString("id")));
        int done = store.getString("doneDay", "").equals(today) ? store.getInt("done", 0) : 0;
        int plant = plant(done, pick.left());

        if (run != null && (run.optLong("hz") > 0 || run.optLong("end") == 0 || run.optLong("end") > now)) {
            boolean found = pick.task() != null && pick.task().id().equals(run.optString("id"));
            return new Face(running(run), false, found ? pick.task().title() : "지금 할 일", "", plant,
                    run.optString("id"), new Button("이어 보기", RUN), null, RUN);
        }
        if (store.getBoolean("signedOut", false)) return open;
        String energy = Phone.energy(c, now);
        if (energy.equals(Phone.REST)) return plain("휴식 중", "오늘은 쉬는 날", "할 일은 내일 다시 보여요", 1, null);
        JSONObject event = event(c, now);
        if (event != null) {
            return plain("지금 약속, " + Phone.hour(event.optLong("e")) + "까지", event.optString("t"), "", plant, null);
        }
        boolean low = energy.equals("low");
        String seen = store.getString("seen", "");
        if (!low && !seen.isEmpty()
                && ChronoUnit.DAYS.between(LocalDate.parse(seen), LocalDate.parse(today)) >= AWAY_DAYS) {
            return plain("오랜만이에요", "하나만 골라 볼까요?", "", 1, new Button("시작하기", TODAY));
        }

        Face face;
        if (pick.task() == null) {
            Button next = new Button("다음 거 보기", TODAY);
            face = done == 0 && pick.left() == 0 ? plain("비어 있는 날이에요", "오늘 할 일이 없어요", "", plant, next)
                    : plain(done > 0 ? "오늘 " + done + "개 해냈어요" : "PUSH를 눌러야 완료돼요",
                            "할 일을 다 했어요", "", plant, next);
        } else {
            Pick.Row x = pick.task();
            String rank = x.rank() == 0 ? "" : x.rank() + "순위";
            String when = x.time() + (x.time().isEmpty() || rank.isEmpty() ? "" : ", ") + rank;
            face = new Face(low ? "딱 5분만" : when.isEmpty() ? "지금 할 일" : when, false, x.title(), "", plant, x.id(),
                    low ? new Button("5분만 하기", FIVE) : new Button("실행하기", GO),
                    low ? new Button("오늘은 쉴래", REST) : new Button("하기 싫어", HATE), TODAY);
        }
        return now - fresh <= OLD_MS ? face : new Face(read(fresh, now), true, face.title, face.line, face.plant,
                face.task, face.main, face.other, face.tap);
    }

    /** The next moment at which the words change on their own. */
    static long next(Context c, long now) {
        SharedPreferences store = Phone.store(c);
        long dayStart = store.getInt("dayStart", 0) * Phone.MINUTE;
        long next = Phone.dayEnd(day(now - dayStart), dayStart);
        next = sooner(next, store.getLong("fresh", 0) + OLD_MS + 1, now);
        JSONObject run = Phone.object(c, "timer").optJSONObject("run");
        if (run != null) next = sooner(next, run.optLong("end"), now);
        JSONArray events = Phone.array(c, "events");
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            next = sooner(sooner(next, e.optLong("s"), now), e.optLong("e"), now);
        }
        for (Pick.Row x : Pick.rows(Phone.array(c, "tasks"))) {
            if (x.date().isEmpty() || x.time().isEmpty()) continue;
            next = sooner(next, java.time.LocalDateTime.parse(x.date() + "T" + x.time())
                    .atZone(Phone.ZONE).toInstant().toEpochMilli(), now);
        }
        return next;
    }

    private static long sooner(long next, long at, long now) {
        return at > now ? Math.min(next, at) : next;
    }

    private static String day(long at) {
        return Instant.ofEpochMilli(at).atZone(Phone.ZONE).toLocalDate().toString();
    }

    private static String running(JSONObject run) {
        long left = run.optLong("left");
        if (run.optLong("hz") > 0) {
            return "멈춰 뒀어요" + (left > 0 ? ", " + (left + Phone.MINUTE - 1) / Phone.MINUTE + "분 남음" : "");
        }
        long end = run.optLong("end");
        return "하는 중" + (end > 0 ? ", " + Phone.hour(end) + "까지" : "");
    }

    private static String read(long fresh, long now) {
        LocalDate on = Instant.ofEpochMilli(fresh).atZone(Phone.ZONE).toLocalDate();
        return (day(now).equals(on.toString()) ? "" : on.getMonthValue() + "/" + on.getDayOfMonth() + " ")
                + Phone.hour(fresh) + "에 받은 목록";
    }

    private static JSONObject event(Context c, long now) {
        JSONObject found = null;
        JSONArray events = Phone.array(c, "events");
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if (e.optLong("s") <= now && now < e.optLong("e")
                    && (found == null || e.optLong("s") > found.optLong("s"))) found = e;
        }
        return found;
    }

    private static Set<String> ids(Context c, String key) {
        Set<String> out = new HashSet<>();
        JSONArray list = Phone.array(c, key);
        for (int i = 0; i < list.length(); i++) out.add(list.optString(i));
        return out;
    }

    /** `stageOf` in pixel-plants.js, then `plantImage` in pixel-ui.js. */
    static int plant(int done, int left) {
        int total = done + left;
        int stage = total < FEW.length ? FEW[total][done] : done;
        if (stage < 6) return stage + 1;
        return left == 0 || stage > 10 ? 9 : stage > 7 ? 8 : 7;
    }
}
