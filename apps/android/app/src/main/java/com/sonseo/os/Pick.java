package com.sonseo.os;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * The task to do now, chosen as the page does it: `pickCurrent` in now-model.js and
 * `group` in tasks-model.js. Both sides are tested with apps/web/test/pick-cases.json.
 *
 * @param task null when nothing is left
 * @param left today's tasks that are not finished, checked ones included
 */
record Pick(Row task, int left) {
    /** Empty words stand for what the task does not have. */
    record Row(String id, String title, String date, String time, String deadline, int rank, boolean star) {}

    /**
     * What decides the order besides the tasks.
     *
     * @param today    the owner's day
     * @param clock    the real hour and minute
     * @param dayStart minutes after midnight at which the owner's day begins
     * @param rest     days spent resting; tasks planned for them wait until the next one
     * @param pass     tasks put off for the moment with "another one"
     * @param last     the task worked on last
     * @param run      the task of a timer that has not been answered yet
     */
    record When(String today, String clock, int dayStart, Set<String> rest, Set<String> checked,
            Set<String> pass, String last, String run) {
        private boolean early(String time) {
            return !time.isEmpty() && Integer.parseInt(time.substring(0, 2)) * 60
                    + Integer.parseInt(time.substring(3, 5)) < dayStart;
        }

        private String ownDay(Row x) {
            return !x.date.isEmpty() && early(x.time) ? LocalDate.parse(x.date).minusDays(1).toString() : x.date;
        }

        /** Sorts 01:00 after 23:00 while both belong to the same day. */
        private String key(String time) {
            return early(time) ? Integer.parseInt(time.substring(0, 2)) + 24 + time.substring(2) : time;
        }

        private boolean today(Row x) {
            String day = ownDay(x);
            if (!day.isEmpty() && day.compareTo(today) > 0) return false;
            while (day.compareTo(today) < 0 && rest.contains(day)) day = LocalDate.parse(day).plusDays(1).toString();
            return day.isEmpty() ? x.deadline.equals(today) : day.equals(today);
        }

        /** Tasks whose time has come, then those without a time, then those still to come. */
        private int bucket(Row x) {
            return x.time.isEmpty() ? 1 : key(x.time).compareTo(key(clock)) <= 0 ? 0 : 2;
        }

        private int late(Row x) {
            return bucket(x) == 0 ? -Integer.parseInt(key(x.time).replace(":", "")) : 0;
        }
    }

    private static String word(JSONObject o, String key) {
        return o.isNull(key) ? "" : o.optString(key);
    }

    static List<Row> rows(JSONArray list) {
        Set<String> parents = new HashSet<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null && word(o, "parentId").isEmpty()) parents.add(o.optString("id"));
        }
        List<Row> out = new ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o == null || o.optBoolean("archived") || parents.contains(word(o, "parentId"))) continue;
            String date = word(o, "dueDate");
            out.add(new Row(o.optString("id"), o.optString("title"), date.equals("unscheduled") ? "" : date,
                    word(o, "dueTime"), word(o, "deadline"), o.optInt("rank"), o.optBoolean("starred")));
        }
        return out;
    }

    static Pick from(List<Row> rows, When w) {
        List<Row> queue = new ArrayList<>();
        int left = 0;
        for (Row x : rows) {
            if (!w.today(x)) continue;
            left++;
            if (!w.checked.contains(x.id)) queue.add(x);
        }
        queue.sort(Comparator.comparingInt(w::bucket).thenComparingInt(w::late)
                .thenComparing(x -> w.bucket(x) == 2 ? w.key(x.time) : "")
                .thenComparingInt(x -> x.rank == 0 ? 9 : x.rank)
                .thenComparing(x -> !x.star)
                .thenComparing(Row::id));
        for (Row x : rows) if (x.id.equals(w.run)) return new Pick(x, left);
        // Once every task was put off, they all come back.
        List<Row> open = queue.stream().filter(x -> !w.pass.contains(x.id)).toList();
        if (open.isEmpty()) open = queue;
        for (Row x : open) if (x.id.equals(w.last)) return new Pick(x, left);
        return new Pick(open.isEmpty() ? null : open.get(0), left);
    }
}
