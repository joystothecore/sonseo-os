package com.sonseo.os;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.AlarmManager;
import android.app.Application;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.util.SizeF;
import android.view.View;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

import java.util.List;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WidgetTest {
    private static final String DAY = "2027-03-10";
    private final Application c = RuntimeEnvironment.getApplication();

    @Before
    public void clock() {
        setClock("15:00");
        MainActivity.visible = false;
    }

    private static long at(String time) {
        return PhoneTest.at(time);
    }

    private static void setClock(String time) {
        long now = at(time);
        Phone.clock = () -> now;
    }

    private static JSONObject view(JSONObject timer, JSONObject... tasks) throws Exception {
        return PhoneTest.view(timer, tasks).put("today", DAY).put("dayStart", 0).put("done", 0)
                .put("until", at("00:00") + 24 * 60 * Phone.MINUTE).put("seen", DAY);
    }

    private static JSONObject run(JSONObject run) throws Exception {
        return new JSONObject().put("run", run.put("id", "a"));
    }

    private Face push(JSONObject view) {
        Phone.push(c, view.toString());
        return Face.of(c, Phone.now());
    }

    private static void says(Face f, String note, String title, String main, String other) {
        assertEquals(note, f.note());
        assertEquals(title, f.title());
        assertEquals(main, f.main() == null ? null : f.main().text() + ":" + f.main().act());
        assertEquals(other, f.other() == null ? null : f.other().text() + ":" + f.other().act());
    }

    @Test
    public void asksToOpenTheAppUntilItKnowsAllTasks() throws Exception {
        says(Face.of(c, Phone.now()), "", "앱을 한 번 열어 주세요", null, null);
        // A page from before the widget sends only the tasks that ring.
        says(push(PhoneTest.view(new JSONObject())), "", "앱을 한 번 열어 주세요", null, null);
        says(push(view(new JSONObject())), "비어 있는 날이에요", "오늘 할 일이 없어요", "다음 거 보기:today", null);
        Phone.signedOut(c);
        says(Face.of(c, Phone.now()), "", "앱을 한 번 열어 주세요", null, null);
    }

    @Test
    public void showsTheTaskToDoNow() throws Exception {
        Face f = push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1), PhoneTest.task("b", "14:00", 0)));
        says(f, "14:00", "일 b", "실행하기:go", "하기 싫어:hate");
        assertEquals("b", f.task());
        assertEquals("16:00, 1순위", push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1))).note());
        JSONObject free = PhoneTest.task("a", "16:00", 0).put("dueTime", JSONObject.NULL);
        assertEquals("지금 할 일", push(view(new JSONObject(), free)).note());
        says(push(view(new JSONObject()).put("done", 7)), "오늘 7개 해냈어요", "할 일을 다 했어요", "다음 거 보기:today", null);
        says(push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)).put("checked", new JSONArray().put("a"))),
                "PUSH를 눌러야 완료돼요", "할 일을 다 했어요", "다음 거 보기:today", null);
    }

    @Test
    public void aTimerComesBeforeEverything() throws Exception {
        JSONObject a = PhoneTest.task("a", "16:00", 1);
        JSONObject busy = view(run(new JSONObject().put("end", at("15:50"))), a).put("mode", "rest");
        says(push(busy), "하는 중, 15:50까지", "일 a", "이어 보기:run", null);
        assertEquals("run", Face.of(c, Phone.now()).tap());
        assertEquals("하는 중", push(view(run(new JSONObject().put("at", 1)), a)).note());
        assertEquals("멈춰 뒀어요, 12분 남음",
                push(view(run(new JSONObject().put("hz", 5).put("left", 11 * Phone.MINUTE + 1)), a)).note());
        assertEquals("멈춰 뒀어요", push(view(run(new JSONObject().put("hz", 5)), a)).note());
        push(view(run(new JSONObject().put("end", at("15:50"))), a).put("mode", "normal"));
        setClock("15:50");
        says(Face.of(c, Phone.now()), "16:00, 1순위", "일 a", "실행하기:go", "하기 싫어:hate");
    }

    @Test
    public void followsTheDay() throws Exception {
        JSONObject v = view(new JSONObject(), PhoneTest.task("a", "16:00", 1));
        says(push(v.put("mode", "low")), "딱 5분만", "일 a", "5분만 하기:five", "오늘은 쉴래:rest");
        JSONArray events = new JSONArray().put(new JSONObject().put("t", "점심").put("s", at("14:30")).put("e", at("15:30")));
        says(push(v.put("events", events)), "지금 약속, 15:30까지", "점심", null, null);
        Face rest = push(v.put("mode", "rest"));
        says(rest, "휴식 중", "오늘은 쉬는 날", null, null);
        assertEquals("할 일은 내일 다시 보여요", rest.line());
        // What the page does not know yet leaves the phone's own knowledge alone.
        says(push(v.put("mode", JSONObject.NULL).put("events", JSONObject.NULL)), "휴식 중", "오늘은 쉬는 날", null, null);
        says(push(v.put("mode", "normal").put("events", new JSONArray()).put("seen", "2027-03-08")),
                "오랜만이에요", "하나만 골라 볼까요?", "시작하기:today", null);
        assertEquals("16:00, 1순위", push(v.put("seen", "2027-03-09")).note());
    }

    @Test
    public void whatWasPlannedForADayOfRestComesBackTomorrow() throws Exception {
        push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)).put("mode", "rest").put("done", 3));
        long tomorrow = at("09:00") + 24 * 60 * Phone.MINUTE;
        Phone.clock = () -> tomorrow;
        Phone.fetched(c, null, null, null, tomorrow);
        Face f = Face.of(c, tomorrow);
        assertEquals("일 a", f.title());
        assertEquals("3/10 15:00에 받은 목록", f.note());
        assertEquals("yesterday's plant is gone", 1, f.plant());
    }

    @Test
    public void readsTheServerWhileTheAppIsClosed() throws Exception {
        push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)).put("mode", "low"));
        setClock("15:30");
        JSONObject tasks = new JSONObject().put("tasks", new JSONArray().put(PhoneTest.task("b", "17:00", 2)));
        JSONObject now = new JSONObject().put("days", new JSONArray().put(new JSONObject().put("day", DAY).put("done", 2)))
                .put("state", new JSONObject().put("day_start", 0).put("seen", at("08:00")));
        JSONObject day = new JSONObject().put("kst_date", DAY).put("cycle", JSONObject.NULL);
        Phone.fetched(c, tasks, now, day, at("15:30"));
        Face f = Face.of(c, Phone.now());
        says(f, "17:00, 2순위", "일 b", "실행하기:go", "하기 싫어:hate");
        assertEquals("two of three done", 5, f.plant());

        setClock("16:31");
        Phone.fetched(c, null, null, null, at("16:31"));
        f = Face.of(c, Phone.now());
        assertTrue(f.stale());
        assertEquals("15:30에 받은 목록", f.note());
        assertEquals("일 b", f.title());
    }

    @Test
    public void growsLikeTheAppsPlant() {
        int[][] want = {{0, 0, 1}, {0, 3, 1}, {1, 2, 3}, {3, 0, 6}, {5, 5, 6}, {6, 4, 7}, {8, 1, 8}, {7, 0, 9}, {11, 2, 9}};
        for (int[] w : want) assertEquals(w[0] + "/" + w[1], w[2], Face.plant(w[0], w[1]));
    }

    @Test
    public void isDrawnAgainWhenTheWordsChange() throws Exception {
        var widgets = shadowOf(AppWidgetManager.getInstance(c));
        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        push(view(new JSONObject()));
        assertFalse(draws(alarms) > 0);
        int id = widgets.createWidget(NowWidget.class, R.layout.widget);
        push(view(run(new JSONObject().put("end", at("15:20"))), PhoneTest.task("a", "15:40", 1)));
        assertEquals("하는 중, 15:20까지, 일 a", widgets.getViewFor(id).getContentDescription());
        assertEquals(at("15:20"), draws(alarms));
        setClock("15:20");
        new AlarmReceiver().onReceive(c, new Intent(AlarmReceiver.DRAW));
        assertEquals("15:40, 1순위, 일 a", widgets.getViewFor(id).getContentDescription());
        assertEquals(at("15:40"), draws(alarms));
        setClock("15:40");
        new AlarmReceiver().onReceive(c, new Intent(AlarmReceiver.DRAW));
        assertEquals(at("16:00") + 1, draws(alarms));
    }

    private long draws(AlarmManager alarms) {
        for (var a : shadowOf(alarms).getScheduledAlarms()) {
            if (AlarmReceiver.DRAW.equals(shadowOf(a.operation).getSavedIntent().getAction())) return a.getTriggerAtMs();
        }
        return 0;
    }

    private View inflate(Face f, float w, float h) {
        return NowWidget.views(c, f, List.of(new SizeF(w, h)), 1, Phone.now()).apply(c, new FrameLayout(c));
    }

    @Test
    public void buttonsStayWholeAndTallAtEverySize() throws Exception {
        Face f = push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)
                .put("title", "아주아주아주긴이름을가진할일 그리고 또 아주 길게 이어지는 이름 😀😀😀😀😀")).put("mode", "low"));
        for (float[] s : new float[][] {{372, 184}, {250, 110}, {300, 100}, {560, 300}, {176, 184}, {110, 100}, {150, 110}, {280, 300}}) {
            for (int percent = ZoomActivity.LEAST; percent <= ZoomActivity.MOST; percent += ZoomActivity.STEP) {
                SizeF size = new SizeF(s[0], s[1]);
                Picture p = new Picture(c, f, size, percent / 100f, 1, Phone.now());
                String at = size + " " + percent;
                assertEquals(at, s[0], p.bitmap.getWidth(), 0);
                if (s[0] < s[1] * 1.25f || s[0] < 240) {
                    assertNull(at, p.main);
                    continue;
                }
                assertTrue(at, p.main.height() >= 48 && p.main.top >= 20 && p.main.bottom <= p.h - 4);
                assertTrue(at, p.main.right <= p.w - 4);
                if (p.other != null) assertTrue(at, p.other.left >= p.main.right && p.other.right <= p.w - 4);
                if (p.w >= 300) assertNotNull(at, p.other);
            }
        }
    }

    /** The home screen may show the picture at another size than it named. */
    @Test
    public void buttonsLieOnTheirDrawingAtAnySize() throws Exception {
        Face f = push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)));
        for (float zoom : new float[] {.7f, 1, 1.2f}) {
            SizeF named = new SizeF(560, 300);
            Picture p = new Picture(c, f, named, zoom, 1, Phone.now());
            for (int[] shown : new int[][] {{560, 300}, {358, 192}}) {
                View v = NowWidget.views(c, f, List.of(named), zoom, Phone.now()).apply(c, new FrameLayout(c));
                v.measure(View.MeasureSpec.makeMeasureSpec(shown[0], View.MeasureSpec.EXACTLY),
                        View.MeasureSpec.makeMeasureSpec(shown[1], View.MeasureSpec.EXACTLY));
                v.layout(0, 0, shown[0], shown[1]);
                for (int id : new int[] {R.id.main, R.id.other}) {
                    var drawn = id == R.id.main ? p.main : p.other;
                    View b = v.findViewById(id);
                    android.graphics.Rect at = new android.graphics.Rect(0, 0, b.getWidth(), b.getHeight());
                    ((FrameLayout) v).offsetDescendantRectToMyCoords(b, at);
                    assertEquals(drawn.left * shown[0] / p.w, at.left, 2);
                    assertEquals(drawn.right * shown[0] / p.w, at.right, 2);
                    assertTrue(at.top <= drawn.top * shown[1] / p.h + 2 && at.bottom == shown[1]);
                }
            }
        }
    }

    @Test
    public void theOwnerSetsTheSizeOfOneWidget() {
        var widgets = shadowOf(c.getSystemService(AppWidgetManager.class));
        int id = widgets.createWidget(NowWidget.class, R.layout.widget);
        int second = widgets.createWidget(NowWidget.class, R.layout.widget);
        var info = new android.appwidget.AppWidgetProviderInfo();
        info.provider = new android.content.ComponentName(c, NowWidget.class);
        widgets.addBoundWidget(id, info);
        Intent open = new Intent(c, ZoomActivity.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        var screen = Robolectric.buildActivity(ZoomActivity.class, open).setup();
        assertEquals(android.app.Activity.RESULT_OK, shadowOf(screen.get()).getResultCode());
        android.widget.SeekBar bar = find(screen.get().getWindow().getDecorView(), android.widget.SeekBar.class);
        assertEquals((100 - ZoomActivity.LEAST) / ZoomActivity.STEP, bar.getProgress());
        bar.setProgress(bar.getMax());
        assertEquals(1.5f, NowWidget.zoom(c, id), 0);
        assertEquals(1, NowWidget.zoom(c, second), 0);
        Phone.save(c, "{\"on\":true}");
        assertEquals(1.5f, NowWidget.zoom(c, id), 0);
        new NowWidget().onDeleted(c, new int[] {id});
        assertEquals(1, NowWidget.zoom(c, id), 0);
    }

    private static <T> T find(View v, Class<T> kind) {
        if (kind.isInstance(v)) return kind.cast(v);
        if (v instanceof android.view.ViewGroup g) {
            for (int i = 0; i < g.getChildCount(); i++) {
                T hit = find(g.getChildAt(i), kind);
                if (hit != null) return hit;
            }
        }
        return null;
    }

    @Test
    public void thePageColoursThePhonesBars() {
        var screen = Robolectric.buildActivity(MainActivity.class).setup().get();
        View page = ((android.view.ViewGroup) screen.findViewById(android.R.id.content)).getChildAt(0);
        int usual = c.getColor(R.color.ground);
        assertBars(page, usual, usual);
        screen.bars("#1c1430", "#453359");
        assertBars(page, 0xff1c1430, 0xff453359);
        screen.bars("red", null);
        assertBars(page, usual, usual);
    }

    private static void assertBars(View page, int top, int bottom) {
        var colors = ((android.graphics.drawable.GradientDrawable) page.getBackground()).getColors();
        assertEquals(top, colors[0]);
        assertEquals(bottom, colors[3]);
    }

    @Test
    public void aTapReachesThePageWithItsTask() throws Exception {
        Face f = push(view(new JSONObject(), PhoneTest.task("a", "16:00", 1)));
        View v = inflate(f, 372, 184);
        assertEquals("실행하기", v.findViewById(R.id.main).getContentDescription());
        v.findViewById(R.id.main).performClick();
        assertEquals("{\"widget\":true,\"act\":\"go\",\"id\":\"a\"}", NowWidget.tapped(shadowOf(c).getNextStartedActivity()));
        v.findViewById(R.id.other).performClick();
        assertEquals("{\"widget\":true,\"act\":\"hate\",\"id\":\"a\"}", NowWidget.tapped(shadowOf(c).getNextStartedActivity()));
        v.performClick();
        Intent open = shadowOf(c).getNextStartedActivity();
        assertEquals("{\"widget\":true,\"act\":\"today\",\"id\":\"a\"}", NowWidget.tapped(open));
        assertEquals(View.GONE, inflate(f, 176, 184).findViewById(R.id.main).getVisibility());
        assertNotNull(Robolectric.buildActivity(MainActivity.class, open).setup().get());
        assertNull(NowWidget.tapped(new Intent(Intent.ACTION_MAIN)));
    }
}
