import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX, HHMM_REGEX } from "../request-helpers.js";

const MOVE_ERROR_STATUS = {
  EVENT_NOT_FOUND: 404,
  EVENT_CHANGED: 409,
  EVENT_NOT_MOVABLE: 409,
  GOOGLE_CALENDAR_WRITE_FORBIDDEN: 403
};

function validSlot(date, time) {
  if (typeof date !== "string" || !DATE_KST_REGEX.test(date) || typeof time !== "string" || !HHMM_REGEX.test(time)) return false;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date);
}

export async function handleScheduleMove({ method, requestId, match, request, runtime, safeAudit, store }) {
  const reply = (status, body) => jsonResponse({ ...body, request_id: requestId }, { status, requestId });
  if (method !== "POST") return reply(405, { ok: false, code: "METHOD_NOT_ALLOWED" });
  let eventId;
  try {
    eventId = decodeURIComponent(match[1]);
  } catch {
    eventId = "";
  }
  if (!/^[A-Za-z0-9_@.-]{1,1024}$/.test(eventId) || /^\.+$/.test(eventId)) return reply(400, { ok: false, code: "INVALID_EVENT_ID" });
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) return reply(parsed.status, { ok: false, code: parsed.code });
  const { approval_confirmed: approved, date, start, expected } = parsed.data;
  if (approved !== true) return reply(403, { ok: false, code: "APPROVAL_REQUIRED" });
  if (!validSlot(date, start) || !validSlot(expected?.date, expected?.start)) {
    return reply(400, { ok: false, code: "INVALID_EVENT_TIME" });
  }
  const moved = await runtime.calendarTasks.moveEvent({
    eventId, dateKst: date, start,
    expected: { dateKst: expected.date, start: expected.start },
    approvalId: `owner_web_${requestId}`
  });
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "EVENT_MOVE",
    decision: moved.ok ? "ALLOW" : "DENY",
    code: moved.code
  });
  return reply(moved.ok ? 200 : MOVE_ERROR_STATUS[moved.code] || 502, moved);
}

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
