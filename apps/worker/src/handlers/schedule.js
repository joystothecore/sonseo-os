import { jsonResponse } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleSchedule({ method, requestId, url, nowFn, runtime }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawDate = url.searchParams.get("date");
  const rawStart = url.searchParams.get("start");
  const rawEnd = url.searchParams.get("end");
  const todayKst = new Date(nowFn() + 9 * 3600 * 1000).toISOString().slice(0, 10);

  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  if ((rawStart && !DATE_KST_REGEX.test(rawStart)) || (rawEnd && !DATE_KST_REGEX.test(rawEnd))) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }

  const startDate = rawStart || rawDate || todayKst;
  const endDate = rawEnd || rawStart || rawDate || todayKst;
  const spanDays = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400_000);
  if (!Number.isFinite(spanDays) || spanDays < 0 || spanDays > 45) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_RANGE", request_id: requestId }, { status: 400, requestId });
  }

  try {
    let events;
    if (!rawDate && !rawStart && !rawEnd) {
      events = await runtime.calendarTasks.listTodayEvents();
    } else if (typeof runtime.calendarTasks.listEventsInRange === "function") {
      events = await runtime.calendarTasks.listEventsInRange(startDate, endDate);
    } else if (startDate === endDate && typeof runtime.calendarTasks.listEventsByDate === "function") {
      events = await runtime.calendarTasks.listEventsByDate(startDate);
    } else {
      events = await runtime.calendarTasks.listTodayEvents();
    }
    return jsonResponse(
      {
        ok: true,
        degraded: false,
        error_code: null,
        start_date: startDate,
        end_date: endDate,
        count: events.length,
        events,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch (err) {
    return jsonResponse(
      {
        ok: true,
        degraded: true,
        error_code: err?.code || "GOOGLE_CALENDAR_UNAVAILABLE",
        start_date: startDate,
        end_date: endDate,
        count: 0,
        events: [],
        request_id: requestId
      },
      { status: 200, requestId }
    );
  }
}
