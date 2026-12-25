package com.sonseo.os;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Application;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Intent;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.time.Duration;
import java.time.OffsetDateTime;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class PhoneTest {
    private static final long MINUTE = 60_000;
    private final Application c = RuntimeEnvironment.getApplication();

    @Before
    public void clock() {
        setClock(at("15:00"));
        MainActivity.visible = false;
        RingService.ringing = null;
    }

    private static void setClock(long time) {
        Phone.clock = () -> time;
    }

    static long at(String time) {
        return OffsetDateTime.parse("2027-03-10T" + time + ":00+09:00").toInstant().toEpochMilli();
    }

    static JSONObject task(String id, String time, int rank) throws Exception {
        return new JSONObject().put("id", id).put("title", "일 " + id).put("dueDate", "2027-03-10")
                .put("dueTime", time).put("rank", rank).put("starred", false);
    }

    static JSONObject view(JSONObject timer, JSONObject... tasks) throws Exception {
        return new JSONObject().put("tasks", new JSONArray(tasks)).put("checked", new JSONArray())
                .put("timer", timer);
    }

    private void push(JSONObject... tasks) throws Exception {
        Phone.push(c, view(new JSONObject(), tasks).toString());
    }

    private long next() {
        AlarmManager.AlarmClockInfo info = c.getSystemService(AlarmManager.class).getNextAlarmClock();
        return info == null ? 0 : info.getTriggerTime();
    }

    private void ringAt(String time) {
        setClock(at(time));
        new AlarmReceiver().onReceive(c, new Intent(AlarmReceiver.RING));
    }

    private Notification notice(String time) {
        return shadowOf(c.getSystemService(NotificationManager.class))
                .getNotification((int) (at(time) / MINUTE));
    }

    private static String text(Notification n, String key) {
        return String.valueOf(n.extras.getCharSequence(key));
    }

    @Test
    public void ringsEachTaskOnceByRank() throws Exception {
        push(task("a", "16:00", 2), task("b", "17:00", 3), task("none", "15:30", 0),
                task("past", "14:00", 1), task("d", "18:00", 1));
        assertEquals(at("16:00"), next());
        ringAt("16:00");
        Notification n = notice("16:00");
        assertEquals("sound", n.getChannelId());
        assertEquals("일 a", text(n, Notification.EXTRA_TITLE));
        assertEquals("지금 16:00, 시작해 볼까요?", text(n, Notification.EXTRA_TEXT));
        assertEquals(2, n.actions.length);
        assertEquals(at("17:00"), next());
        ringAt("17:00");
        assertEquals("popup", notice("17:00").getChannelId());
        ringAt("18:00");
        Alarm song = Alarm.from(shadowOf(c).getNextStartedService());
        assertEquals("song", song.level());
        assertEquals("1순위", song.note());
        assertEquals(0, next());
    }

    @Test
    public void groupsTheSameMinuteAtTheStrongestLevel() throws Exception {
        push(task("a", "16:00", 3), task("b", "16:00", 0), task("c", "16:00", 2));
        ringAt("16:00");
        Notification n = notice("16:00");
        assertEquals("sound", n.getChannelId());
        assertEquals("16:00 할 일 2개", text(n, Notification.EXTRA_TITLE));
        assertEquals("먼저 하나만 해요. 일 c", text(n, Notification.EXTRA_TEXT));
    }

    @Test
    public void ringsEarlierWhenAsked() throws Exception {
        push(task("a", "16:00", 2));
        Phone.save(c, "{\"on\":true,\"before\":10}");
        assertEquals(at("15:50"), next());
        ringAt("15:50");
        assertEquals("10분 뒤 16:00에 시작해요", text(notice("16:00"), Notification.EXTRA_TEXT));
        Phone.save(c, "{\"on\":true,\"before\":0}");
        assertEquals(0, next());
        Phone.save(c, "{\"on\":false}");
        push(task("b", "17:00", 1));
        assertEquals(0, next());
    }

    @Test
    public void skipsWhatIsRunningOrDone() throws Exception {
        long end = at("16:20");
        JSONObject run = new JSONObject().put("run", new JSONObject().put("id", "a").put("end", end));
        Phone.push(c, view(run, task("a", "16:00", 1)).toString());
        // Only the end of the timer is left to ring.
        assertEquals(end, next());
        ringAt("16:20");
        Notification bell = shadowOf(c.getSystemService(NotificationManager.class)).getNotification(Phone.BELL);
        assertEquals("일 a", text(bell, Notification.EXTRA_TITLE));
        assertNull(shadowOf(c).getNextStartedService());

        JSONObject paused = new JSONObject()
                .put("run", new JSONObject().put("id", "b").put("hz", at("16:21")).put("left", 5));
        Phone.push(c, view(paused, task("b", "17:00", 1)).toString());
        assertEquals(0, next());
    }

    @Test
    public void takesBackNoticesOfMovedTasks() throws Exception {
        push(task("a", "16:00", 2));
        ringAt("16:00");
        assertNotNull(notice("16:00"));
        push(task("a", "19:00", 2));
        assertNull(notice("16:00"));
        assertEquals(at("19:00"), next());
    }

    @Test
    public void theServerOnlyReplacesWhatIsOlder() throws Exception {
        push(task("a", "16:00", 2));
        JSONObject server = new JSONObject().put("tasks", new JSONArray().put(task("a", "15:40", 2)));
        Phone.fetched(c, server, null, null, at("15:00") + 1000);
        assertEquals(at("16:00"), next());
        Phone.fetched(c, server, null, null, at("15:01"));
        assertEquals(at("15:40"), next());
        Phone.fetched(c, null, null, null, at("15:02"));
        Phone.fetched(c, new JSONObject("{\"degraded\":true,\"tasks\":[]}"), null, null, at("15:03"));
        assertEquals(at("15:40"), next());
    }

    @Test
    public void snoozeLooksAtTheTaskAgain() throws Exception {
        push(task("a", "16:00", 2));
        ringAt("16:00");
        Alarm a = Alarm.of((int) (at("16:00") / MINUTE), java.util.List.of("a"), at("16:00"), at("16:00"));
        new AlarmReceiver().onReceive(c, a.put(new Intent(AlarmReceiver.SNOOZE)));
        assertNull(notice("16:00"));
        assertEquals(at("16:10"), next());
        ringAt("16:10");
        assertEquals("지금 16:10, 시작해 볼까요?", text(notice("16:00"), Notification.EXTRA_TEXT));
        new AlarmReceiver().onReceive(c, a.put(new Intent(AlarmReceiver.SNOOZE)));
        push();
        assertEquals(0, next());
    }

    @Test
    public void anIgnoredSongRingsOnceMore() throws Exception {
        push(task("a", "16:00", 1));
        ringAt("16:00");
        for (int round = 0; round < 2; round++) {
            var service = Robolectric.buildService(RingService.class, shadowOf(c).getNextStartedService())
                    .create().startCommand(0, 1);
            assertNotNull(notice("16:00").fullScreenIntent);
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(61));
            service.destroy();
            assertEquals("missed", notice("16:00").getChannelId());
            if (round == 0) {
                assertEquals(at("16:10"), next());
                setClock(next());
                new AlarmReceiver().onReceive(c, new Intent(AlarmReceiver.RING));
            }
        }
        assertEquals(0, next());
    }

    @Test
    public void afterARestartOnlyRecentOnesRing() throws Exception {
        push(task("a", "16:00", 2), task("b", "18:00", 2));
        setClock(at("16:05"));
        new AlarmReceiver().onReceive(c, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertNotNull(notice("16:00"));
        assertEquals(at("18:00"), next());
        setClock(at("18:30"));
        new AlarmReceiver().onReceive(c, new Intent(Intent.ACTION_BOOT_COMPLETED));
        assertNull(notice("18:00"));
        assertEquals(0, next());
    }

    @Test
    public void aTappedNoticeReachesThePageOnce() throws Exception {
        push(task("a", "16:00", 2));
        ringAt("16:00");
        Intent go = shadowOf(notice("16:00").actions[0].actionIntent).getSavedIntent();
        var activity = Robolectric.buildActivity(MainActivity.class, go).setup();
        assertNull(notice("16:00"));
        assertTrue(MainActivity.visible);
        activity.pause();
        assertFalse(MainActivity.visible);
    }

    private void energy(String mode, String date, int dayStart, String asked) throws Exception {
        JSONObject now = new JSONObject().put("state", new JSONObject().put("day_start", dayStart)
                .put("timer", new JSONObject()));
        JSONObject day = new JSONObject().put("kst_date", date)
                .put("cycle", mode == null ? JSONObject.NULL : new JSONObject().put("energy_mode", mode));
        Phone.fetched(c, null, now, day, at(asked));
    }

    @Test
    public void onADayOfRestEverythingOnlyPopsUp() throws Exception {
        push(task("a", "16:00", 1), task("b", "17:00", 2), task("d", "18:00", 1), task("e", "19:00", 0));
        energy("recovery", "2027-03-10", 0, "15:00");
        ringAt("16:00");
        assertNull(shadowOf(c).getNextStartedService());
        assertEquals("popup", notice("16:00").getChannelId());
        assertNull(notice("16:00").fullScreenIntent);
        ringAt("17:00");
        assertEquals("popup", notice("17:00").getChannelId());
        // No answer changes nothing; back to normal, the song plays again.
        Phone.fetched(c, null, null, null, at("17:10"));
        assertEquals(at("18:00"), next());
        energy("normal", "2027-03-10", 0, "17:20");
        ringAt("18:00");
        assertEquals("song", Alarm.from(shadowOf(c).getNextStartedService()).level());
        assertEquals(0, next());
    }

    @Test
    public void theDayOfRestEndsWithTheOwnersDay() throws Exception {
        setClock(at("02:00"));
        push(task("a", "03:00", 1), task("b", "07:00", 1));
        JSONObject now = new JSONObject().put("state", new JSONObject().put("day_start", 360));
        assertEquals("2027-03-09", Phone.today(now, at("02:00")));
        assertEquals("2027-03-10", Phone.today(now, at("06:00")));
        assertEquals("2027-03-10", Phone.today(null, at("02:00")));
        energy("recovery", "2027-03-09", 360, "02:00");
        ringAt("03:00");
        assertEquals("popup", notice("03:00").getChannelId());
        ringAt("07:00");
        assertEquals("song", Alarm.from(shadowOf(c).getNextStartedService()).level());
    }

    @Test
    public void aTimerEndsSilentlyOnADayOfRest() throws Exception {
        long end = at("16:20");
        Phone.push(c, view(new JSONObject().put("play", new JSONObject().put("t", "놀기").put("end", end))).toString());
        JSONObject day = new JSONObject().put("kst_date", "2027-03-10")
                .put("cycle", new JSONObject().put("energy_mode", "recovery"));
        Phone.fetched(c, null, null, day, at("15:00"));
        ringAt("16:20");
        assertEquals("popup", shadowOf(c.getSystemService(NotificationManager.class))
                .getNotification(Phone.BELL).getChannelId());
    }

    @Test
    public void onlyOurPageMayReadThePlaceAndOnlyOnceAllowed() {
        var activity = Robolectric.buildActivity(MainActivity.class).setup().get();
        var page = (android.view.ViewGroup) ((android.view.ViewGroup) activity.findViewById(android.R.id.content))
                .getChildAt(0);
        var client = shadowOf((android.webkit.WebView) page.getChildAt(0)).getWebChromeClient();
        var answers = new java.util.ArrayList<Boolean>();
        android.webkit.GeolocationPermissions.Callback answer = (origin, allow, retain) -> answers.add(allow);

        client.onGeolocationPermissionsShowPrompt("https://example.com/", answer);
        assertEquals(java.util.List.of(false), answers);

        client.onGeolocationPermissionsShowPrompt("https://" + Sync.HOST + "/", answer);
        assertEquals(1, answers.size());
        String[] place = {android.Manifest.permission.ACCESS_COARSE_LOCATION};
        activity.onRequestPermissionsResult(3, place, new int[] {-1});
        assertEquals(java.util.List.of(false, false), answers);
        assertFalse(Phone.store(c).getBoolean("asked", false));

        shadowOf(c).grantPermissions(place);
        client.onGeolocationPermissionsShowPrompt("https://" + Sync.HOST + "/", answer);
        assertEquals(java.util.List.of(false, false, true), answers);
    }
}
