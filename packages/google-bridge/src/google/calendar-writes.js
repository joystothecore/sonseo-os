// Adding and moving events, only with an approval, and never sent twice.
import { sha256Hex } from "../validation.js";
import { eventLock, GOOGLE_CALENDAR_API_BASE } from "./calendar.js";
import { googleApiFetch } from "./request.js";
import { addDaysYmd, resolveDateKst, toKstDateString, toKstHHMM } from "./shared.js";

export function makeCalendarWrites({ fetchFn, now, oauthClient, safeCalId }) {
  const eventIdemMap = new Map();

  async function addApprovedEvent({
    summary,
    dateKst = "today",
    start = "15:00",
    end = "16:00",
    category = "general",
    location = null,
    approvalId,
    idempotencyKey
  }) {
    if (!approvalId || !String(approvalId).trim()) {
      return { ok: false, code: "APPROVAL_REQUIRED", event: null };
    }
    if (!idempotencyKey || !String(idempotencyKey).trim()) {
      return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED", event: null };
    }
    const key = String(idempotencyKey).trim();
    if (eventIdemMap.has(key)) {
      return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", event: structuredClone(eventIdemMap.get(key)) };
    }

    const cleanSummary = String(summary ?? "").trim().slice(0, 160);
    if (!cleanSummary) {
      return { ok: false, code: "EMPTY_EVENT_SUMMARY", event: null };
    }

    const targetDate = resolveDateKst(dateKst, now());
    const startTime = /^\d{2}:\d{2}$/.test(String(start)) ? String(start) : "15:00";
    const endTime = /^\d{2}:\d{2}$/.test(String(end)) ? String(end) : "16:00";
    // An event that ends at or before its start time runs past midnight.
    const endDate = endTime <= startTime ? addDaysYmd(targetDate, 1) : targetDate;

    // Provider-side deterministic idempotency ID (base32hex subset: lowercase hex 0-9a-f)
    const deterministicId = `sonseo${(await sha256Hex(key)).slice(0, 32)}`;
    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${safeCalId}/events`;

    try {
      // Single-shot write: NEVER auto-retry uncertain writes
      const res = await googleApiFetch(oauthClient, fetchFn, url, {
        method: "POST",
        allowSingleAuthRetry: false,
        body: {
          id: deterministicId,
          summary: cleanSummary,
          location: location ? String(location).slice(0, 120) : undefined,
          description: `SONSEO OS approved write (${String(approvalId)})`,
          start: { dateTime: `${targetDate}T${startTime}:00+09:00`, timeZone: "Asia/Seoul" },
          end: { dateTime: `${endDate}T${endTime}:00+09:00`, timeZone: "Asia/Seoul" }
        }
      });

      if (res.status === 409) {
        const replay = {
          id: deterministicId,
          dateKst: targetDate,
          start: startTime,
          end: endTime,
          summary: cleanSummary,
          category: String(category || "general"),
          location: location ? String(location).slice(0, 120) : null,
          approval_id: String(approvalId)
        };
        eventIdemMap.set(key, replay);
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", event: structuredClone(replay) };
      }

      if (res.status === 401 || res.status === 403) {
        return { ok: false, code: "GOOGLE_CALENDAR_WRITE_FORBIDDEN", event: null };
      }
      if (!res.ok) {
        return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", event: null };
      }

      const data = await res.json().catch(() => ({}));
      const created = {
        id: String(data?.id || deterministicId),
        dateKst: targetDate,
        start: startTime,
        end: endTime,
        summary: cleanSummary,
        category: String(category || "general"),
        isFocus: false,
        location: location ? String(location).slice(0, 120) : null,
        visibility: String(data?.visibility || "default"),
        approval_id: String(approvalId)
      };
      eventIdemMap.set(key, created);
      return { ok: true, deduplicated: false, code: "EVENT_CREATED", event: structuredClone(created) };
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", event: null };
    }
  }

  // Moves one event and keeps its length. The owner's drop on the timetable is the approval.
  async function moveEvent({ eventId, dateKst, start, expected, approvalId }) {
    const fail = (code, event = null) => ({ ok: false, code, event });
    if (!String(approvalId ?? "").trim()) return fail("APPROVAL_REQUIRED");
    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${safeCalId}/events/${encodeURIComponent(eventId)}`;
    const view = (startMs, endMs) => ({
      id: eventId, dateKst: toKstDateString(startMs), start: toKstHHMM(new Date(startMs).toISOString()),
      endDateKst: toKstDateString(endMs), end: toKstHHMM(new Date(endMs).toISOString())
    });
    let item;
    try {
      const res = await googleApiFetch(oauthClient, fetchFn, url, { allowSingleAuthRetry: true });
      if (res.status === 404 || res.status === 410) return fail("EVENT_NOT_FOUND");
      if (!res.ok) return fail("GOOGLE_CALENDAR_READ_FAILED");
      item = await res.json();
    } catch {
      return fail("GOOGLE_CALENDAR_READ_FAILED");
    }
    if (item?.status === "cancelled") return fail("EVENT_NOT_FOUND");
    if (eventLock(item)) return fail("EVENT_NOT_MOVABLE");
    const oldStart = Date.parse(item.start.dateTime);
    const oldEnd = Date.parse(item.end.dateTime);
    if (!item.etag || !Number.isFinite(oldStart) || !Number.isFinite(oldEnd)) return fail("GOOGLE_CALENDAR_READ_FAILED");
    const newStart = Date.parse(`${dateKst}T${start}:00+09:00`);
    const newEnd = newStart + oldEnd - oldStart;
    const current = view(oldStart, oldEnd);
    // A lost response may leave the move already done.
    if (oldStart === newStart) return { ok: true, code: "EVENT_MOVED", event: current };
    if (current.dateKst !== expected.dateKst || current.start !== expected.start) return fail("EVENT_CHANGED", current);
    const at = (ms, old) => ({ dateTime: new Date(ms).toISOString(), timeZone: old.timeZone || "Asia/Seoul" });
    try {
      // Single-shot write: NEVER auto-retry uncertain writes
      const res = await googleApiFetch(oauthClient, fetchFn, `${url}?sendUpdates=none`, {
        method: "PATCH",
        headers: { "If-Match": item.etag },
        body: { start: at(newStart, item.start), end: at(newEnd, item.end) }
      });
      if (res.status === 412) return fail("EVENT_CHANGED");
      if (res.status === 401 || res.status === 403) return fail("GOOGLE_CALENDAR_WRITE_FORBIDDEN");
      if (!res.ok) return fail("PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
      return { ok: true, code: "EVENT_MOVED", event: view(newStart, newEnd) };
    } catch {
      return fail("PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
    }
  }

  return { addApprovedEvent, moveEvent };
}
