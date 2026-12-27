// Reading events from Google Calendar.
import { googleApiFetch } from "./request.js";
import {
  addDaysYmd, cleanUntrusted, generateId, resolveDateKst, toKstDateString, toKstHHMM
} from "./shared.js";

export const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

// Why an event has to be changed in Google Calendar itself, or null when it can be moved here.
export function eventLock(item) {
  if (!item?.start?.dateTime || !item?.end?.dateTime) return "all_day";
  if (item.recurringEventId || item.recurrence?.length) return "repeats";
  if (item.attendees?.some(person => !person.self)) return "guests";
  if (item.locked || (item.organizer && !item.organizer.self) || (item.eventType && item.eventType !== "default")) return "read_only";
  return null;
}

export function makeCalendar({ fetchFn, now, oauthClient, safeCalId }) {
  async function listEventsInRange(startDateKst = "today", endDateKst = startDateKst) {
    const startDate = resolveDateKst(startDateKst, now());
    const rawEnd = resolveDateKst(endDateKst, now());
    const endDate = rawEnd < startDate ? startDate : rawEnd;
    const timeMin = encodeURIComponent(`${startDate}T00:00:00+09:00`);
    const timeMax = encodeURIComponent(`${endDate}T23:59:59+09:00`);
    const url = `${GOOGLE_CALENDAR_API_BASE}/calendars/${safeCalId}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${timeMin}&timeMax=${timeMax}`;

    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "GET",
      allowSingleAuthRetry: true
    });
    if (!res.ok) {
      console.error("GOOGLE_CALENDAR_READ_ERROR", res.status);
      const err = new Error(`Google Calendar read failed (${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_CALENDAR_FORBIDDEN" : "GOOGLE_CALENDAR_READ_FAILED";
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    const items = Array.isArray(data?.items) ? data.items : [];
    const mapped = [];
    for (const item of items) {
      if (item?.status === "cancelled") continue;
      const isAllDay = Boolean(item?.start?.date && !item?.start?.dateTime);
      const summary = cleanUntrusted(item?.summary || "(제목 없음)").slice(0, 160);
      const location = item?.location ? cleanUntrusted(item.location).slice(0, 120) : null;
      const visibility = String(item?.visibility || "default");
      // "Free" in Google Calendar: shown, but it does not take up the owner's time.
      const isFree = item?.transparency === "transparent";
      const colorId = /^(?:[1-9]|1[01])$/.test(item?.colorId) ? String(item.colorId) : null;
      const baseId = String(item.id || generateId("evt"));

      if (isAllDay) {
        const rawStart = String(item.start.date).slice(0, 10);
        const rawExclusiveEnd = String(item?.end?.date || addDaysYmd(rawStart, 1)).slice(0, 10);
        const lastInclusive = addDaysYmd(rawExclusiveEnd, -1);
        const clampStart = rawStart < startDate ? startDate : rawStart;
        const clampEnd = lastInclusive > endDate ? endDate : lastInclusive;
        let cur = clampStart;
        for (let step = 0; step < 45 && cur <= clampEnd; step += 1) {
          mapped.push({
            id: cur === rawStart ? baseId : `${baseId}_${cur}`,
            dateKst: cur,
            endDateKst: cur,
            start: "00:00",
            end: "23:59",
            isAllDay: true,
            lock: "all_day",
            isFree,
            colorId,
            summary,
            category: "general",
            isFocus: false,
            location,
            visibility
          });
          cur = addDaysYmd(cur, 1);
        }
      } else {
        const startMs = Date.parse(item?.start?.dateTime || "");
        const endMs = Date.parse(item?.end?.dateTime || "");
        const eventDate = Number.isFinite(startMs) ? toKstDateString(startMs) : startDate;
        if (eventDate < startDate || eventDate > endDate) continue;
        mapped.push({
          id: baseId,
          dateKst: eventDate,
          endDateKst: Number.isFinite(endMs) ? toKstDateString(endMs) : null,
          start: toKstHHMM(item?.start?.dateTime),
          end: toKstHHMM(item?.end?.dateTime),
          isAllDay: false,
          lock: eventLock(item),
          isFree,
          colorId,
          summary,
          category: "general",
          isFocus: false,
          location,
          visibility
        });
      }
    }
    return mapped;
  }

  async function listEventsByDate(dateKst = "today") {
    const targetDate = resolveDateKst(dateKst, now());
    return listEventsInRange(targetDate, targetDate);
  }

  async function listTodayEvents() {
    return listEventsByDate("today");
  }

  return { listEventsInRange, listEventsByDate, listTodayEvents };
}
