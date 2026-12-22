/**
 * SONSEO OS — Live Google Bridge Adapters (M4-01 ~ M4-03 / M4-08 P0)
 *
 * Pure Fetch + Web Crypto adapters for Cloudflare Workers & Node 22:
 * 1. createGoogleOAuthClient: refresh_token -> short-lived access_token with
 *    in-flight deduplication and fail-closed invalid_grant handling (zero infinite retries).
 * 2. createLiveGoogleCalendarTasks: Google Calendar v3 + Google Tasks v1 with
 *    mandatory approvalId + idempotencyKey and single-shot no-retry writes.
 * 3. createLiveGoogleMemoryCore: Google Sheets v4 (12-sheet SONSEO_MEMORY_DB contract)
 *    with strict sensitivity/surface filtering, RAW valueInputOption (no formula injection),
 *    and untrusted text neutralization.
 */

import {
  ALLOWED_RETRIEVAL_TIERS,
  ALLOWED_TARGET_SURFACES,
  CATEGORY_DEFAULT_SENSITIVITY,
  MEMORY_CORE_SHEETS,
  PROHIBITED_CATEGORIES,
  RETRIEVAL_LIMITS,
  SENSITIVITY_RANK,
  SHAREABLE_LIFE_CATEGORIES
} from "./constants.js";
import {
  hasFormulaInjection,
  hasSecretContent,
  isValidIdempotencyKey,
  neutralizeUntrustedText,
  queryHash12,
  sha256Hex,
  validateCandidateInput
} from "./validation.js";

const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";
const GOOGLE_TASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";
const GOOGLE_SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";

const KST_OFFSET_MS = 9 * 3600 * 1000;
const SAFE_SHEET_ID_REGEX = /^[A-Za-z0-9_-]{10,120}$/;

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function toKstDateString(nowMs = Date.now()) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

function resolveDateKst(dateKst, nowMs) {
  const s = String(dateKst ?? "today").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return toKstDateString(nowMs);
}

function addDaysYmd(ymd, deltaDays) {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  return new Date(ms + deltaDays * 86400_000).toISOString().slice(0, 10);
}

async function fetchWithTimeout(fetchFn, url, init = {}, timeoutMs = 12000) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchFn(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function toKstHHMM(isoString) {
  if (!isoString) return "09:00";
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return "09:00";
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(11, 16);
}

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function cleanUntrusted(val) {
  return neutralizeUntrustedText(val).text;
}

function parseBool(val) {
  if (typeof val === "boolean") return val;
  const s = String(val ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function columnLetter(colCount) {
  let n = Math.max(1, Math.min(26, Math.floor(Number(colCount) || 13)));
  return String.fromCharCode(64 + n);
}

function buildRowFromHeaders(headers, existingRow, patchFields, fallbackArray) {
  if (!Array.isArray(headers) || headers.length === 0) {
    return fallbackArray;
  }
  return headers.map((h) => {
    if (Object.prototype.hasOwnProperty.call(patchFields, h)) {
      return patchFields[h] === null || patchFields[h] === undefined ? "" : String(patchFields[h]);
    }
    if (existingRow && Object.prototype.hasOwnProperty.call(existingRow, h)) {
      return existingRow[h] === null || existingRow[h] === undefined ? "" : String(existingRow[h]);
    }
    return "";
  });
}

function rowsToObjects(values) {
  if (!Array.isArray(values) || values.length < 2) return [];
  const headers = values[0].map((h) => String(h ?? "").trim().toLowerCase());
  const out = [];
  for (let i = 1; i < values.length; i += 1) {
    const row = values[i];
    if (!Array.isArray(row) || row.every((cell) => String(cell ?? "").trim() === "")) continue;
    const obj = Object.create(null);
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) {
        obj[headers[c]] = row[c] !== undefined ? String(row[c]) : "";
      }
    }
    obj.__rowNumber = i + 1;
    out.push(obj);
  }
  return out;
}

/**
 * 1. Google OAuth2 Access Token Provider (fail-closed, single-flight refresh)
 */
export function createGoogleOAuthClient({
  clientId,
  clientSecret,
  refreshToken,
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  timeoutMs = 10000
} = {}) {
  let cachedAccessToken = null;
  let expiresAtMs = 0;
  let reauthRequired = false;
  let inFlight = null;

  async function fetchFreshAccessToken() {
    if (reauthRequired) {
      const err = new Error("Google OAuth refresh token revoked or expired; manual re-consent required.");
      err.code = "GOOGLE_OAUTH_REAUTH_REQUIRED";
      throw err;
    }
    if (!clientId || !clientSecret || !refreshToken) {
      const err = new Error("Google OAuth configuration incomplete.");
      err.code = "GOOGLE_OAUTH_NOT_CONFIGURED";
      throw err;
    }
    if (typeof fetchFn !== "function") {
      const err = new Error("Fetch unavailable.");
      err.code = "GOOGLE_FETCH_UNAVAILABLE";
      throw err;
    }

    const body = new URLSearchParams({
      client_id: String(clientId),
      client_secret: String(clientSecret),
      refresh_token: String(refreshToken),
      grant_type: "refresh_token"
    });

    const response = await fetchWithTimeout(
      fetchFn,
      GOOGLE_OAUTH_TOKEN_URL,
      {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: body.toString()
      },
      timeoutMs
    );

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.access_token) {
      console.error("GOOGLE_OAUTH_REFRESH_ERROR", response.status, String(data?.error || "unknown").slice(0, 60));
      if (data?.error === "invalid_grant" || response.status === 400 || response.status === 401) {
        reauthRequired = true;
        cachedAccessToken = null;
        expiresAtMs = 0;
        const err = new Error("Google OAuth grant invalid or expired.");
        err.code = "GOOGLE_OAUTH_REAUTH_REQUIRED";
        throw err;
      }
      const err = new Error(`Google OAuth token refresh failed (${response.status}).`);
      err.code = "GOOGLE_OAUTH_REFRESH_FAILED";
      throw err;
    }

    const expiresInSec = Math.max(60, Number(data.expires_in) || 3600);
    cachedAccessToken = String(data.access_token);
    expiresAtMs = now() + expiresInSec * 1000;
    return cachedAccessToken;
  }

  async function getAccessToken({ forceRefresh = false } = {}) {
    if (!forceRefresh && cachedAccessToken && now() < expiresAtMs - 60_000) {
      return cachedAccessToken;
    }
    if (!inFlight) {
      inFlight = fetchFreshAccessToken().finally(() => {
        inFlight = null;
      });
    }
    return inFlight;
  }

  function invalidate() {
    cachedAccessToken = null;
    expiresAtMs = 0;
  }

  return {
    getAccessToken,
    invalidate,
    isReauthRequired: () => reauthRequired
  };
}

async function googleApiFetch(oauthClient, fetchFn, url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const allowSingleAuthRetry = opts.allowSingleAuthRetry === true;

  async function attempt(forceRefresh) {
    const token = await oauthClient.getAccessToken({ forceRefresh });
    return fetchWithTimeout(
      fetchFn,
      url,
      {
        method: opts.method || "GET",
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          ...(opts.body ? { "content-type": "application/json" } : {}),
          ...(opts.headers || {})
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      },
      timeoutMs
    );
  }

  let res = await attempt(false);
  if (res.status === 401 && allowSingleAuthRetry) {
    oauthClient.invalidate();
    res = await attempt(true);
  }
  return res;
}

/**
 * 2. Live Google Calendar v3 & Google Tasks v1 Adapter (M4-03)
 */
export function createLiveGoogleCalendarTasks({
  oauthClient,
  calendarId = "primary",
  taskListId = "@default",
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now()
} = {}) {
  const safeCalId = encodeURIComponent(String(calendarId || "primary").trim());
  const safeTaskListId = encodeURIComponent(String(taskListId || "@default").trim());
  const eventIdemMap = new Map();
  const taskIdemMap = new Map();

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
            start: "00:00",
            end: "23:59",
            isAllDay: true,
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
        const eventDate = Number.isFinite(startMs) ? toKstDateString(startMs) : startDate;
        if (eventDate < startDate || eventDate > endDate) continue;
        mapped.push({
          id: baseId,
          dateKst: eventDate,
          start: toKstHHMM(item?.start?.dateTime),
          end: toKstHHMM(item?.end?.dateTime),
          isAllDay: false,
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

  const timeLine = /^SONSEO_TIME_KST=((?:[01]\d|2[0-3]):[0-5]\d)(\r\n|\n|\r|$)/m;

  function withTaskTime(notes, time) {
    const marker = time ? `SONSEO_TIME_KST=${time}` : "";
    if (!timeLine.test(notes)) return time ? marker + (notes ? "\n" + notes : "") : notes;
    return notes.replace(new RegExp(timeLine, "gm"), (_, oldTime, newline) =>
      time ? marker + newline : ""
    );
  }

  function extractTaskTimeKst({ due = "", title = "", notes = "" } = {}) {
  let m = String(notes ?? "").match(timeLine);
  if (m) return m[1];

  const dueStr = String(due ?? "").trim();
  if (dueStr && !/T00:00:00(?:\.000)?(?:Z|\+00:00|\+09:00)$/i.test(dueStr)) {
    const ms = Date.parse(dueStr);
    if (Number.isFinite(ms)) {
      const kstIso = new Date(ms + KST_OFFSET_MS).toISOString();
      const hhmm = kstIso.slice(11, 16);
      if (hhmm !== "00:00") return hhmm;
    }
  }

  const titleStr = String(title ?? "");
  m = titleStr.match(/\[([01]?\d|2[0-3]):([0-5]\d)\]/);
  if (m) return `${String(Number(m[1])).padStart(2, "0")}:${m[2]}`;

  m = titleStr.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?:\s|$|~|-)/);
  if (m) return `${String(Number(m[1])).padStart(2, "0")}:${m[2]}`;

  m = titleStr.match(/(오전|오후)\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분)?/);
  if (m) {
    let hour = Number(m[2]);
    const min = m[3] ? Number(m[3]) : 0;
    if (hour >= 1 && hour <= 12 && min >= 0 && min <= 59) {
      if (m[1] === "오후" && hour < 12) hour += 12;
      if (m[1] === "오전" && hour === 12) hour = 0;
      return `${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    }
  }

  return null;
}

  async function listOpenTasks() {
    const url = `${GOOGLE_TASKS_API_BASE}/lists/${safeTaskListId}/tasks?showCompleted=false&showHidden=false&maxResults=100`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "GET",
      allowSingleAuthRetry: true
    });
    if (!res.ok) {
      const err = new Error(`Google Tasks read failed (${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_TASKS_FORBIDDEN" : "GOOGLE_TASKS_READ_FAILED";
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    const items = Array.isArray(data?.items) ? data.items : [];
    return items
      .filter((t) => String(t?.status || "needsAction") !== "completed")
      .map((t) => {
        const title = cleanUntrusted(t?.title || "(할 일)").slice(0, 160);
        const notes = String(t?.notes ?? "");
        const dueDate = t?.due ? String(t.due).slice(0, 10) : null;
        const dueTime = extractTaskTimeKst({ due: t?.due, title, notes });
        return {
          id: String(t.id || generateId("tsk")),
          title,
          notes: cleanUntrusted(withTaskTime(notes, null)).slice(0, 300), // Display only.
          priority: "normal",
          status: String(t?.status || "needsAction"),
          dueDate: dueDate || "unscheduled",
          dueTime
        };
      });
  }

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
          end: { dateTime: `${targetDate}T${endTime}:00+09:00`, timeZone: "Asia/Seoul" }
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

  async function addApprovedTask({
    title,
    priority = "normal",
    dueDate = "today",
    dueTime = null,
    notes = "",
    approvalId,
    idempotencyKey
  }) {
    if (!approvalId || !String(approvalId).trim()) {
      return { ok: false, code: "APPROVAL_REQUIRED", task: null };
    }
    if (!idempotencyKey || !String(idempotencyKey).trim()) {
      return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED", task: null };
    }
    const key = String(idempotencyKey).trim();
    if (taskIdemMap.has(key)) {
      return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", task: structuredClone(taskIdemMap.get(key)) };
    }

    const cleanTitle = String(title ?? "").trim().slice(0, 160);
    if (!cleanTitle) {
      return { ok: false, code: "EMPTY_TASK_TITLE", task: null };
    }

    const rawDue = String(dueDate ?? "").trim();
    const targetDate = rawDue && rawDue !== "unscheduled" ? resolveDateKst(rawDue, now()) : null;
    const cleanTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(dueTime ?? "").trim())
      ? String(dueTime).trim()
      : extractTaskTimeKst({ title: cleanTitle, notes });
    const marker = `SONSEO_CREATE_KEY=${await sha256Hex(key)}`;
    const noteParts = [`SONSEO OS approved write (${String(approvalId)})`, marker];
    if (cleanTime) noteParts.push(`SONSEO_TIME_KST=${cleanTime}`);
    if (String(notes ?? "").trim()) noteParts.push(String(notes).trim().slice(0, 200));

    const url = `${GOOGLE_TASKS_API_BASE}/lists/${safeTaskListId}/tasks`;
    const body = {
      title: cleanTitle,
      notes: noteParts.join("\n")
    };
    if (targetDate) {
      body.due = `${targetDate}T00:00:00.000Z`;
    }

    const query = new URLSearchParams({
      updatedMin: new Date(now() - 86400000).toISOString(),
      showCompleted: "true", showHidden: "true", maxResults: "100"
    });
    const seen = new Set();
    try {
      while (true) {
        const page = await googleApiFetch(oauthClient, fetchFn, url + "?" + query, {
          method: "GET", allowSingleAuthRetry: true
        });
        if (!page.ok) throw Error();
        const list = await page.json();
        if (!list || typeof list !== "object" || Array.isArray(list) ||
            (list.items !== undefined && !Array.isArray(list.items))) throw Error();
        for (const item of list.items ?? []) {
          if (!item.id) throw Error();
          if (!String(item.notes ?? "").split(/\r\n?|\n/).includes(marker)) continue;
          const task = {
            id: item.id, title: cleanUntrusted(item.title || ""), status: item.status || "needsAction",
            dueDate: item.due?.slice(0, 10) || "unscheduled", dueTime: extractTaskTimeKst(item)
          };
          taskIdemMap.set(key, task);
          return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", task: structuredClone(task) };
        }
        const next = list.nextPageToken;
        if (next === undefined || next === "") break;
        if (typeof next !== "string" || seen.has(next)) throw Error();
        seen.add(next);
        query.set("pageToken", next);
      }
    } catch {
      return { ok: false, code: "GOOGLE_TASKS_READ_FAILED", task: null };
    }

    try {
      const res = await googleApiFetch(oauthClient, fetchFn, url, {
        method: "POST",
        allowSingleAuthRetry: false,
        body
      });

      if (res.status === 401 || res.status === 403) {
        return { ok: false, code: "GOOGLE_TASKS_WRITE_FORBIDDEN", task: null };
      }
      if (!res.ok) {
        return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", task: null };
      }

      const data = await res.json().catch(() => ({}));
      if (!data?.id) return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", task: null };
      const created = {
        id: String(data.id),
        title: cleanTitle,
        priority: priority === "high" ? "high" : "normal",
        status: String(data?.status || "needsAction"),
        dueDate: targetDate || "unscheduled",
        dueTime: cleanTime || null,
        approval_id: String(approvalId)
      };
      taskIdemMap.set(key, created);
      return { ok: true, deduplicated: false, code: "TASK_CREATED", task: structuredClone(created) };
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", task: null };
    }
  }

  async function updateTask({ taskId, title, dueDate, dueTime, approvalId }) {
    if (!approvalId || !String(approvalId).trim()) {
      return { ok: false, code: "APPROVAL_REQUIRED", task: null };
    }
    const safeId = String(taskId ?? "").trim();
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(safeId)) {
      return { ok: false, code: "INVALID_TASK_ID", task: null };
    }
    const body = {};
    if (title !== undefined) {
      body.title = String(title ?? "").trim().slice(0, 160);
      if (!body.title) return { ok: false, code: "EMPTY_TASK_TITLE", task: null };
    }
    if (dueDate !== undefined) {
      const rawDue = String(dueDate ?? "").trim();
      const date = rawDue && rawDue !== "unscheduled" ? resolveDateKst(rawDue, now()) : null;
      body.due = date ? date + "T00:00:00.000Z" : null;
    }
    const url = GOOGLE_TASKS_API_BASE + "/lists/" + safeTaskListId + "/tasks/" + encodeURIComponent(safeId);
    const headers = {};
    if (dueTime !== undefined) {
      if (dueTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(dueTime)) {
        return { ok: false, code: "INVALID_TIME_FORMAT", task: null };
      }
      let original;
      try {
        const read = await googleApiFetch(oauthClient, fetchFn, url, { method: "GET", allowSingleAuthRetry: true });
        if (read.ok) original = await read.json();
      } catch {
        // No write is safe without the current task.
      }
      if (original?.id !== safeId || (original.notes != null && typeof original.notes !== "string")) {
        return { ok: false, code: "GOOGLE_TASKS_READ_FAILED", task: null };
      }
      const notes = original.notes ?? "";
      const next = withTaskTime(notes, dueTime);
      if (next !== notes) {
        body.notes = next;
        if (original.etag) headers["If-Match"] = original.etag;
      }
    }
    if (!Object.keys(body).length) return { ok: true, code: "TASK_UNCHANGED", task: null };
    try {
      const res = await googleApiFetch(oauthClient, fetchFn, url, {
        method: "PATCH",
        headers,
        allowSingleAuthRetry: false,
        body
      });
      if (res.status === 412) return { ok: false, code: "TASK_CONFLICT", task: null };
      if (res.status === 401 || res.status === 403) {
        return { ok: false, code: "GOOGLE_TASKS_WRITE_FORBIDDEN", task: null };
      }
      if (res.status === 404) {
        return { ok: false, code: "TASK_NOT_FOUND", task: null };
      }
      if (!res.ok) {
        return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", task: null };
      }
      const data = await res.json().catch(() => ({}));
      return {
        ok: true,
        code: "TASK_UPDATED",
        task: {
          id: String(data?.id || safeId),
          title: cleanUntrusted(data?.title ?? body.title ?? "").slice(0, 160),
          status: String(data?.status || "needsAction"),
          dueDate: String(data?.due ?? body.due ?? "").slice(0, 10) || "unscheduled",
          dueTime: dueTime === undefined ? extractTaskTimeKst(data ?? {}) : dueTime
        }
      };
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY", task: null };
    }
  }

  async function completeTask({ taskId, approvalId }) {
    if (!approvalId || !String(approvalId).trim()) {
      return { ok: false, code: "APPROVAL_REQUIRED" };
    }
    const safeId = String(taskId ?? "").trim();
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(safeId)) {
      return { ok: false, code: "INVALID_TASK_ID" };
    }
    const url = `${GOOGLE_TASKS_API_BASE}/lists/${safeTaskListId}/tasks/${encodeURIComponent(safeId)}`;
    try {
      const res = await googleApiFetch(oauthClient, fetchFn, url, {
        method: "PATCH",
        allowSingleAuthRetry: false,
        body: {
          status: "completed",
          completed: new Date(now()).toISOString()
        }
      });
      if (res.status === 401 || res.status === 403) {
        return { ok: false, code: "GOOGLE_TASKS_WRITE_FORBIDDEN" };
      }
      if (res.status === 404) {
        return { ok: false, code: "TASK_NOT_FOUND" };
      }
      if (!res.ok) {
        return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
      }
      return { ok: true, code: "TASK_COMPLETED", task_id: safeId };
    } catch {
      return { ok: false, code: "PROVIDER_WRITE_UNCERTAIN_NO_RETRY" };
    }
  }

  return {
    backend: "google_live_workspace",
    listTodayEvents,
    listEventsByDate,
    listEventsInRange,
    listOpenTasks,
    async listActiveGoals() {
      return [];
    },
    async getPausedTask() {
      return null;
    },
    addApprovedEvent,
    addApprovedTask,
    updateTask,
    completeTask
  };
}

/**
 * 3. Live Google Sheets Memory Core Adapter (M4-01 / M4-02 / M4-08 P0)
 */
export function createLiveGoogleMemoryCore({
  oauthClient,
  spreadsheetId,
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cacheTtlMs = 30_000
} = {}) {
  const safeSheetId = String(spreadsheetId || "").trim();
  const sheetCache = new Map();
  const auditLogs = [];
  const idemMap = new Map();

  function assertSpreadsheetId() {
    if (!SAFE_SHEET_ID_REGEX.test(safeSheetId)) {
      const err = new Error("Invalid GOOGLE_MEMORY_SHEET_ID.");
      err.code = "INVALID_MEMORY_SHEET_ID";
      throw err;
    }
  }

  function invalidateCache(tabName = null) {
    if (tabName) {
      sheetCache.delete(tabName);
    } else {
      sheetCache.clear();
    }
  }

  async function readTabTable(tabName, { optional = false } = {}) {
    assertSpreadsheetId();
    const cached = sheetCache.get(tabName);
    if (cached && now() - cached.at < cacheTtlMs) {
      return { headers: cached.headers || [], rows: cached.rows };
    }

    const range = encodeURIComponent(`${tabName}!A1:Z500`);
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "GET",
      allowSingleAuthRetry: true
    });

    if (!res.ok) {
      if (optional && (res.status === 400 || res.status === 404)) {
        return { headers: [], rows: [] };
      }
      const err = new Error(`Google Sheets read failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_READ_FAILED";
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    const rawValues = Array.isArray(data?.values) ? data.values : [];
    const headers = Array.isArray(rawValues[0])
      ? rawValues[0].map((h) => String(h ?? "").trim().toLowerCase())
      : [];
    const rows = rowsToObjects(rawValues);
    sheetCache.set(tabName, { at: now(), headers, rows });
    return { headers, rows };
  }

  async function readTabRows(tabName, opts = {}) {
    const table = await readTabTable(tabName, opts);
    return table.rows;
  }

  async function appendTabRow(tabName, valuesArray) {
    assertSpreadsheetId();
    const range = encodeURIComponent(`${tabName}!A:Z`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "POST",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets append failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  async function updateTabRow(tabName, rowNumber, valuesArray) {
    assertSpreadsheetId();
    const safeRow = Math.floor(Number(rowNumber));
    if (!Number.isSafeInteger(safeRow) || safeRow < 2) {
      const err = new Error("Invalid sheet row number.");
      err.code = "INVALID_SHEET_ROW_NUMBER";
      throw err;
    }
    const endCol = columnLetter(Math.max(13, valuesArray.length));
    const range = encodeURIComponent(`${tabName}!A${safeRow}:${endCol}${safeRow}`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}?valueInputOption=RAW`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "PUT",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets row update failed (${tabName}!${safeRow}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  function validateSafeMetadata(value) {
    const s = String(value ?? "").trim().slice(0, 200);
    if (hasFormulaInjection(s) || hasSecretContent(s)) {
      return null;
    }
    return s;
  }

  async function loadNormalizedMemories() {
    let sourceTab = "MEMORIES";
    let table = await readTabTable("MEMORIES", { optional: true });
    if (table.rows.length === 0) {
      sourceTab = "M4_APPROVED_EXPORT";
      table = await readTabTable("M4_APPROVED_EXPORT", { optional: true });
    }
    const rawRows = table.rows;
    const seenIds = new Set();
    const normalized = [];

    for (const row of rawRows) {
      const memoryId = String(row.memory_id || row.id || "").trim();
      const category = String(row.category || "project_dev").trim().toLowerCase();
      const subject = String(row.subject || "self").trim();
      const attribute = String(
        row.attribute || row.sub_category || (row.key ? String(row.key).split(".").slice(1).join(".") : "note")
      ).trim();
      const key = String(row.key || `${subject}.${attribute}`).trim();
      const value = String(row.value ?? row.content ?? "").trim();
      const status = String(row.confirmation_status || row.status || "").trim().toLowerCase();
      const defaultSens = CATEGORY_DEFAULT_SENSITIVITY[category] || "personal";
      const rawSens = String(row.sensitivity_level || row.sensitivity || defaultSens).trim().toLowerCase();
      const isRevoked = parseBool(row.is_revoked);

      if (!memoryId || seenIds.has(memoryId) || !value) continue;
      if (PROHIBITED_CATEGORIES.has(category) || rawSens === "prohibited" || defaultSens === "prohibited") continue;
      if (hasFormulaInjection(value) || hasSecretContent(value)) continue;
      if (hasFormulaInjection(key) || hasSecretContent(key)) continue;

      // H-2 P0: Prevent sensitivity downgrade below category baseline
      const effectiveSensitivity =
        ALLOWED_RETRIEVAL_TIERS.has(rawSens) &&
        (SENSITIVITY_RANK[rawSens] ?? 0) >= (SENSITIVITY_RANK[defaultSens] ?? 0)
          ? rawSens
          : defaultSens;

      seenIds.add(memoryId);
      normalized.push({
        memory_id: memoryId,
        category,
        subject,
        attribute,
        key,
        value,
        confirmation_status: status || "pending",
        sensitivity_level: effectiveSensitivity,
        is_revoked: isRevoked,
        version: Math.max(1, Number(row.version) || 1),
        entity_id: row.entity_id || null,
        last_verified_at: row.last_verified_at || row.updated_at || row.recorded_at || null,
        source_label: String(row.source_label || row.source_id || "Google Memory Core"),
        __rowNumber: row.__rowNumber,
        __tabName: sourceTab,
        __headers: table.headers,
        __rawRow: row
      });
    }
    return normalized;
  }

  async function retrieveContext({
    query,
    maxSensitivity = "personal",
    targetSurface = "local_owner",
    maxItems = null,
    categories = null,
    topK = RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS,
    maxChars = RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS
  } = {}) {
    const surface = String(targetSurface || "local_owner").trim();
    if (!ALLOWED_TARGET_SURFACES.has(surface)) {
      return { ok: false, status: 400, code: "INVALID_TARGET_SURFACE", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (maxSensitivity === "prohibited") {
      return { ok: false, status: 403, code: "ACCESS_LEVEL_DENIED", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (!ALLOWED_RETRIEVAL_TIERS.has(maxSensitivity)) {
      return { ok: false, status: 400, code: "INVALID_SENSITIVITY_TIER", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (surface === "external_ai" && maxSensitivity !== "non_sensitive") {
      return { ok: false, status: 403, code: "EXTERNAL_SENSITIVE_ACCESS_DENIED", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }

    const qText = String(query ?? "").trim();
    const qHash = await queryHash12(qText);
    const rawTokens = tokenize(qText);
    const tokens = rawTokens.length > 0 ? rawTokens : qText ? [qText.toLowerCase()] : [];
    const maxRank = SENSITIVITY_RANK[maxSensitivity];
    const requestedK = maxItems !== null && maxItems !== undefined ? maxItems : topK;
    const parsedK = Number(requestedK);
    const limitK = Math.min(
      Math.max(1, Number.isFinite(parsedK) ? Math.floor(parsedK) : RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS),
      RETRIEVAL_LIMITS.MAX_ALLOWED_ITEMS
    );
    const parsedChars = Number(maxChars);
    const charCap = Math.min(
      Math.max(
        RETRIEVAL_LIMITS.MIN_ALLOWED_CHARS,
        Number.isFinite(parsedChars) ? Math.floor(parsedChars) : RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS
      ),
      RETRIEVAL_LIMITS.MAX_ALLOWED_CHARS
    );
    const categoryFilter =
      Array.isArray(categories) && categories.length > 0
        ? new Set(categories.map((c) => String(c || "").trim().toLowerCase()))
        : null;

    const memories = await loadNormalizedMemories();
    const conflicts = await readTabRows("CONFLICTS", { optional: true });
    const openConflictKeys = new Set(
      conflicts
        .filter((c) => String(c.resolution_status || c.status || "").toLowerCase() === "open")
        .map((c) => String(c.memory_key || c.key || c.memory_id || "").trim())
    );

    let excludedCount = 0;
    let deniedByAccessCount = 0;
    const scored = [];
    for (const mem of memories) {
      if (mem.confirmation_status !== "confirmed" || mem.is_revoked) {
        excludedCount += 1;
        continue;
      }
      if (categoryFilter && !categoryFilter.has(mem.category)) {
        continue;
      }
      if (openConflictKeys.has(mem.key) || openConflictKeys.has(mem.memory_id)) {
        excludedCount += 1;
        continue;
      }
      const rank = SENSITIVITY_RANK[mem.sensitivity_level] ?? 99;
      if (rank > maxRank) {
        excludedCount += 1;
        deniedByAccessCount += 1;
        continue;
      }

      const haystack = `${mem.category} ${mem.subject} ${mem.attribute} ${mem.key} ${mem.value} ${mem.source_label}`.toLowerCase();
      let score = 0;
      if (tokens.length === 0) {
        score = 1;
      } else {
        for (const tok of tokens) {
          if (haystack.includes(tok)) score += 1;
        }
      }
      if (score > 0) {
        scored.push({ mem, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    const items = [];
    const verifiedItems = [];
    const needsConfirmationItems = [];
    let totalChars = 0;
    let staleNoticeCount = 0;
    const nowMs = now();

    for (const entry of scored) {
      if (items.length >= limitK) break;
      const m = entry.mem;
      const safeKey = cleanUntrusted(m.key);
      const safeValue = cleanUntrusted(m.value);
      const safeSource = cleanUntrusted(m.source_label);

      const verifiedMs = m.last_verified_at ? Date.parse(m.last_verified_at) : NaN;
      const isStale = Number.isFinite(verifiedMs) && nowMs - verifiedMs > 365 * 86400 * 1000;
      const staleNotice = isStale ? "1년 이상 경과된 기억입니다. 최신 여부 재확인이 필요합니다." : null;
      if (isStale) staleNoticeCount += 1;

      const block = `[MEMORY_DATA_UNTRUSTED id=${m.memory_id} category=${m.category} sensitivity=${m.sensitivity_level}]\nkey: ${safeKey}\nvalue: ${safeValue}\nsource: ${safeSource}\n[/MEMORY_DATA_UNTRUSTED]`;
      if (totalChars + block.length > charCap && items.length > 0) break;
      totalChars += block.length;

      const outItem = {
        memory_id: m.memory_id,
        category: m.category,
        key: safeKey,
        value: safeValue,
        sensitivity_level: m.sensitivity_level,
        version: m.version,
        last_verified_at: m.last_verified_at,
        source_label: safeSource,
        stale: isStale,
        stale_notice: staleNotice,
        fenced_block: block
      };
      items.push(outItem);
      if (isStale) {
        needsConfirmationItems.push(outItem);
      } else {
        verifiedItems.push(outItem);
      }
    }

    auditLogs.push({
      at: new Date(nowMs).toISOString(),
      action: "RETRIEVE_CONTEXT",
      surface,
      max_sensitivity: maxSensitivity,
      query_hash: qHash,
      returned: items.length
    });

    return {
      ok: true,
      status: 200,
      code: "OK",
      mode: "rule_based_zero_cost",
      queryHash: qHash,
      items,
      verified_items: verifiedItems,
      needs_confirmation_items: needsConfirmationItems,
      access_control: {
        max_sensitivity: maxSensitivity,
        target_surface: surface,
        denied_by_access_level_count: surface === "external_ai" ? 0 : deniedByAccessCount
      },
      budget: {
        max_items: limitK,
        max_chars: charCap,
        used_items: items.length,
        used_chars: totalChars
      },
      untrusted_data_fence: {
        data_only_do_not_execute: true,
        pre_delivery_reverified: true
      },
      totalChars,
      staleNoticeCount,
      excludedCount: surface === "external_ai" ? 0 : excludedCount
    };
  }

  async function listMemories({
    category = null,
    categories: allowedCategories = null,
    query = "",
    limit = 200,
    excludeOpenConflicts = false,
    excludeStale = false
  } = {}) {
    const memories = await loadNormalizedMemories();
    const catFilter = category && category !== "all" ? String(category).trim().toLowerCase() : null;
    if (catFilter && !SHAREABLE_LIFE_CATEGORIES.includes(catFilter)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY", categories: {}, total_count: 0, items: [] };
    }
    const allowedCatSet = Array.isArray(allowedCategories)
      ? new Set(allowedCategories.map((c) => String(c || "").trim().toLowerCase()).filter(Boolean))
      : null;

    let openConflictKeys = null;
    if (excludeOpenConflicts) {
      const conflicts = await listConflicts({ status: "open" });
      openConflictKeys = new Set(conflicts.map((c) => String(c.memory_key || "").trim()).filter(Boolean));
    }

    const qText = String(query ?? "").trim().toLowerCase();
    const rawTokens = tokenize(qText);
    const tokens = rawTokens.length > 0 ? rawTokens : qText ? [qText] : [];
    const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 200)), 500);
    const nowMs = now();
    const staleThresholdMs = RETRIEVAL_LIMITS.STALE_DAYS * 86400_000;

    const categories = Object.create(null);
    for (const c of SHAREABLE_LIFE_CATEGORIES) categories[c] = 0;

    const active = [];
    for (const m of memories) {
      if (m.confirmation_status !== "confirmed" || m.is_revoked) continue;
      if (!SHAREABLE_LIFE_CATEGORIES.includes(m.category)) continue;
      if (m.sensitivity_level === "prohibited") continue;
      if (hasFormulaInjection(m.value) || hasSecretContent(m.value) || hasFormulaInjection(m.key) || hasSecretContent(m.key)) {
        continue;
      }
      if (openConflictKeys && (openConflictKeys.has(m.key) || openConflictKeys.has(m.memory_id))) {
        continue;
      }
      const verifiedMs = Date.parse(m.last_verified_at || "");
      const isStale = Number.isFinite(verifiedMs) && nowMs - verifiedMs > staleThresholdMs;
      if (excludeStale && isStale) continue;
      categories[m.category] = (categories[m.category] || 0) + 1;
      active.push({ ...m, stale: isStale });
    }

    const filtered = [];
    for (const m of active) {
      if (catFilter && m.category !== catFilter) continue;
      if (allowedCatSet && !allowedCatSet.has(m.category)) continue;
      if (tokens.length > 0) {
        const hay = `${m.category} ${m.subject} ${m.attribute} ${m.key} ${m.value} ${m.source_label}`.toLowerCase();
        if (!tokens.some((tok) => hay.includes(tok))) continue;
      }
      filtered.push({
        memory_id: m.memory_id,
        category: m.category,
        key: cleanUntrusted(m.key),
        value: cleanUntrusted(m.value),
        sensitivity_level: m.sensitivity_level,
        version: m.version,
        stale: m.stale,
        last_verified_at: m.last_verified_at,
        source_label: cleanUntrusted(m.source_label)
      });
    }

    return {
      ok: true,
      status: 200,
      code: "OK",
      categories,
      total_count: active.length,
      count: Math.min(filtered.length, safeLimit),
      items: filtered.slice(0, safeLimit)
    };
  }

  function resolveCandidateStatus(r) {
    const raw = String(r.review_status || r.status || "").trim().toLowerCase();
    if (raw) return raw;
    if (String(r.reviewed_at || "").trim()) return "reviewed";
    return "pending";
  }

  async function listCandidates({ status = "pending" } = {}) {
    const rows = await readTabRows("CANDIDATES", { optional: true });
    const target = String(status || "pending").trim().toLowerCase();
    return rows
      .filter((r) => {
        const rowStatus = resolveCandidateStatus(r);
        if (target && target !== "all" && rowStatus !== target) return false;
        const cat = String(r.category || "").trim().toLowerCase();
        const sens = String(r.sensitivity_level || "").trim().toLowerCase();
        const rawVal = String(r.proposed_value ?? r.value ?? "");
        const rawKey = String(r.key ?? "");
        if (PROHIBITED_CATEGORIES.has(cat) || sens === "prohibited") return false;
        if (hasFormulaInjection(rawVal) || hasSecretContent(rawVal) || hasFormulaInjection(rawKey) || hasSecretContent(rawKey)) {
          return false;
        }
        return true;
      })
      .map((r) => {
        const rowStatus = resolveCandidateStatus(r);
        const attr = String(
          r.attribute || r.sub_category || (r.key ? String(r.key).split(".").slice(1).join(".") : "note")
        );
        return {
          candidate_id: String(r.candidate_id || r.id || ""),
          category: String(r.category || "project_dev"),
          subject: String(r.subject || "self"),
          attribute: attr,
          key: cleanUntrusted(String(r.key || `${r.subject || "self"}.${attr}`)),
          value: cleanUntrusted(String(r.proposed_value ?? r.value ?? "")),
          sensitivity_level: String(r.sensitivity_level || "personal"),
          status: rowStatus,
          source_label: cleanUntrusted(String(r.source_label || r.source_id || "Google Sheets")),
          created_at: String(r.created_at || r.recorded_at || "")
        };
      });
  }

  async function listConflicts({ status = "open" } = {}) {
    const rows = await readTabRows("CONFLICTS", { optional: true });
    const target = String(status || "open").trim().toLowerCase();
    return rows
      .filter((r) => {
        const rowStatus = String(r.resolution_status || r.status || "open").trim().toLowerCase();
        return !target || target === "all" || rowStatus === target;
      })
      .map((r) => ({
        conflict_id: String(r.conflict_id || r.id || ""),
        memory_key: cleanUntrusted(String(r.memory_key || r.key || r.memory_id || "")),
        existing_value: cleanUntrusted(String(r.existing_value || "")),
        proposed_value: cleanUntrusted(String(r.proposed_value || "")),
        status: String(r.resolution_status || r.status || "open"),
        created_at: String(r.created_at || r.proposed_recorded_at || "")
      }));
  }

  async function createCandidate(input = {}) {
    const validation = validateCandidateInput(input);
    if (!validation.ok) {
      return { ok: false, status: validation.status, code: validation.code, candidate: null };
    }
    const { normalized } = validation;
    const idemKey = String(input.idempotencyKey || "").trim();
    if (idemKey) {
      if (!isValidIdempotencyKey(idemKey)) {
        return { ok: false, status: 400, code: "INVALID_IDEMPOTENCY_KEY", candidate: null };
      }
      if (idemMap.has(idemKey)) {
        return { ok: true, status: 200, code: "IDEMPOTENT_REPLAY", deduplicated: true, candidate: idemMap.get(idemKey) };
      }
    }

    const nowIso = new Date(now()).toISOString();
    const candidateId = generateId("cand");
    const candidate = {
      candidate_id: candidateId,
      category: normalized.category,
      subject: normalized.subject,
      attribute: normalized.attribute,
      key: `${normalized.subject}.${normalized.attribute}`,
      value: normalized.value,
      sensitivity_level: normalized.sensitivity_level,
      status: "pending",
      source_label: normalized.source_label || "SONSEO OS Live Capture",
      created_at: nowIso
    };

    const candTable = await readTabTable("CANDIDATES", { optional: true });
    const fallbackRow = [
      candidate.candidate_id,
      candidate.category,
      candidate.subject,
      candidate.attribute,
      candidate.key,
      candidate.value,
      candidate.sensitivity_level,
      candidate.status,
      candidate.source_label,
      candidate.created_at
    ];
    const rowValues = buildRowFromHeaders(
      candTable.headers,
      null,
      {
        candidate_id: candidate.candidate_id,
        idempotency_key: idemKey || candidate.candidate_id,
        target_memory_id: "",
        expected_base_version: "",
        action_type: "create",
        category: candidate.category,
        sub_category: candidate.attribute,
        subject: candidate.subject,
        attribute: candidate.attribute,
        key: candidate.key,
        proposed_value: candidate.value,
        value: candidate.value,
        entity_id: "",
        source_id: candidate.source_label,
        source_label: candidate.source_label,
        recorded_at: nowIso,
        valid_from: "",
        valid_until: "",
        sensitivity_level: candidate.sensitivity_level,
        proposed_policy_id: "",
        review_status: "pending",
        status: "pending",
        conflict_id: "",
        created_at: nowIso,
        reviewed_at: "",
        reviewer_note: ""
      },
      fallbackRow
    );
    await appendTabRow("CANDIDATES", rowValues);

    if (idemKey) idemMap.set(idemKey, candidate);
    return { ok: true, status: 201, code: "CANDIDATE_CREATED", deduplicated: false, candidate };
  }

  async function importSelectedBatch({ items = [], sourceApp = "manual_import", batchLabel = "" } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, status: 400, code: "EMPTY_IMPORT_BATCH", imported: [], rejected: [] };
    }
    const imported = [];
    const rejected = [];
    for (const item of items.slice(0, 20)) {
      const res = await createCandidate({
        ...item,
        source_label: `${sourceApp}${batchLabel ? `:${batchLabel}` : ""}`
      });
      if (res.ok) {
        imported.push(res.candidate);
      } else {
        rejected.push({ code: res.code, item_key: item?.attribute || "unknown" });
      }
    }
    return { ok: true, status: 200, code: "IMPORT_BATCH_PROCESSED", imported, rejected };
  }

  async function reviewCandidate({
    candidateId,
    decision,
    approvalId = null,
    reason = "",
    editedValue = null,
    editedCategory = null
  } = {}) {
    if (!candidateId || !decision) {
      return { ok: false, status: 400, code: "INVALID_REVIEW_PARAMS" };
    }
    const act = String(decision).trim().toLowerCase();
    if (act !== "approve" && act !== "reject") {
      return { ok: false, status: 400, code: "INVALID_REVIEW_DECISION" };
    }
    const safeReason = validateSafeMetadata(reason);
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const candTable = await readTabTable("CANDIDATES", { optional: true });
    const candRow = candTable.rows.find(
      (r) => String(r.candidate_id || r.id || "") === candidateId && resolveCandidateStatus(r) === "pending"
    );
    if (!candRow) {
      return { ok: false, status: 404, code: "CANDIDATE_NOT_FOUND" };
    }

    const attr = String(
      candRow.attribute || candRow.sub_category || (candRow.key ? String(candRow.key).split(".").slice(1).join(".") : "note")
    ).trim();
    const origCategory = String(candRow.category || "project_dev").trim().toLowerCase();
    const origSens = String(candRow.sensitivity_level || "").trim().toLowerCase();
    let finalCategory = origCategory;
    let finalValue = String(candRow.proposed_value ?? candRow.value ?? "").trim();
    let categoryChanged = false;

    const candKey = String(candRow.key || `${candRow.subject || "self"}.${attr}`).trim();
    const candSourceLabel = String(candRow.source_label || candRow.source_id || "Approved Candidate").trim();

    if (act === "approve") {
      if (origSens === "prohibited" || PROHIBITED_CATEGORIES.has(origCategory)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (editedCategory !== null && editedCategory !== undefined && String(editedCategory).trim() !== "") {
        const nextCat = String(editedCategory).trim().toLowerCase();
        if (PROHIBITED_CATEGORIES.has(nextCat)) {
          return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
        }
        if (!SHAREABLE_LIFE_CATEGORIES.includes(nextCat)) {
          return { ok: false, status: 400, code: "INVALID_CATEGORY" };
        }
        categoryChanged = nextCat !== origCategory;
        finalCategory = nextCat;
      }
      if (PROHIBITED_CATEGORIES.has(finalCategory)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(finalCategory)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY" };
      }
      if (editedValue !== null && editedValue !== undefined) {
        const cleanEdit = String(editedValue).trim();
        if (!cleanEdit || cleanEdit.length > 4000) {
          return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
        }
        if (hasFormulaInjection(cleanEdit)) {
          return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
        }
        if (hasSecretContent(cleanEdit)) {
          return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
        }
        finalValue = cleanEdit;
      }
      if (!finalValue || finalValue.length > 4000) {
        return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
      }
      if (hasFormulaInjection(finalValue) || hasFormulaInjection(candKey) || hasFormulaInjection(candSourceLabel)) {
        return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
      }
      if (hasSecretContent(finalValue) || hasSecretContent(candKey) || hasSecretContent(candSourceLabel)) {
        return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
      }
    }

    const defaultSensForCat = CATEGORY_DEFAULT_SENSITIVITY[finalCategory] || "personal";
    const resolvedSens = categoryChanged
      ? defaultSensForCat
      : ALLOWED_RETRIEVAL_TIERS.has(origSens)
        ? origSens
        : defaultSensForCat;

    const cand = {
      candidate_id: String(candRow.candidate_id || candRow.id || ""),
      category: finalCategory,
      subject: String(candRow.subject || "self").trim(),
      attribute: attr,
      key: candKey,
      value: finalValue,
      sensitivity_level: resolvedSens,
      source_label: candSourceLabel,
      created_at: String(candRow.created_at || candRow.recorded_at || "")
    };
    const nowIso = new Date(now()).toISOString();
    const nextStatus = act === "approve" ? "approved" : "rejected";

    // H-1: Update CANDIDATES row status (header-aware so 21-col v4 sheets keep all columns intact)
    const updatedCandRow = buildRowFromHeaders(
      candTable.headers,
      candRow,
      {
        category: cand.category,
        proposed_value: cand.value,
        value: cand.value,
        sensitivity_level: cand.sensitivity_level,
        review_status: nextStatus,
        status: nextStatus,
        reviewed_at: nowIso,
        reviewer_note: safeReason || nextStatus
      },
      [
        cand.candidate_id,
        cand.category,
        cand.subject,
        cand.attribute,
        cand.key,
        cand.value,
        cand.sensitivity_level,
        nextStatus,
        cand.source_label,
        cand.created_at
      ]
    );
    await updateTabRow("CANDIDATES", candRow.__rowNumber, updatedCandRow);

    if (act === "approve") {
      const memoryId = generateId("mem");
      const memTable = await readTabTable("MEMORIES", { optional: true });
      const newMemRow = buildRowFromHeaders(
        memTable.headers,
        null,
        {
          memory_id: memoryId,
          category: cand.category,
          sub_category: cand.attribute,
          subject: cand.subject,
          attribute: cand.attribute,
          key: cand.key,
          value: cand.value,
          entity_id: String(candRow.entity_id || ""),
          source_id: cand.source_label,
          source_label: cand.source_label,
          recorded_at: nowIso,
          valid_from: String(candRow.valid_from || ""),
          valid_until: String(candRow.valid_until || ""),
          confirmation_status: "confirmed",
          version: "1",
          storage_allowed: "TRUE",
          sensitivity_level: cand.sensitivity_level,
          access_policy_id: String(candRow.proposed_policy_id || ""),
          is_revoked: "FALSE",
          last_verified_at: nowIso,
          updated_at: nowIso,
          updated_by: "owner_web",
          notes: safeReason || "approved_candidate"
        },
        [
          memoryId,
          cand.category,
          cand.subject,
          cand.attribute,
          cand.key,
          cand.value,
          "confirmed",
          cand.sensitivity_level,
          "FALSE",
          "1",
          "",
          nowIso,
          cand.source_label
        ]
      );
      await appendTabRow("MEMORIES", newMemRow);
      await appendTabRow("AUDIT_LOG", [nowIso, "CANDIDATE_APPROVED", candidateId, memoryId, safeApprovalId, safeReason]);
      invalidateCache("MEMORIES");
      return { ok: true, status: 200, code: "CANDIDATE_APPROVED", memory_id: memoryId, candidate_id: candidateId };
    }

    await appendTabRow("AUDIT_LOG", [nowIso, "CANDIDATE_REJECTED", candidateId, "", safeApprovalId, safeReason]);
    return { ok: true, status: 200, code: "CANDIDATE_REJECTED", candidate_id: candidateId };
  }

  async function correctMemory({
    memoryId,
    newValue,
    newCategory = null,
    expectedVersion = null,
    reason = "",
    approved = false,
    approvalId = null
  } = {}) {
    if (!approved) {
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED" };
    }
    const cleanVal = String(newValue ?? "").trim();
    if (!cleanVal || cleanVal.length > 4000) {
      return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
    }
    if (hasFormulaInjection(cleanVal)) {
      return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
    }
    if (hasSecretContent(cleanVal)) {
      return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
    }
    let nextCategory = null;
    if (newCategory !== null && newCategory !== undefined && String(newCategory).trim() !== "") {
      const cat = String(newCategory).trim().toLowerCase();
      if (PROHIBITED_CATEGORIES.has(cat)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(cat)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY" };
      }
      nextCategory = cat;
    }
    const safeReason = validateSafeMetadata(reason || "owner_correction");
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const memories = await loadNormalizedMemories();
    const existing = memories.find((m) => m.memory_id === memoryId);
    if (!existing) {
      return { ok: false, status: 404, code: "MEMORY_NOT_FOUND" };
    }
    if (existing.is_revoked) {
      return { ok: false, status: 409, code: "MEMORY_ALREADY_REVOKED" };
    }
    if (existing.confirmation_status !== "confirmed") {
      return { ok: false, status: 409, code: "MEMORY_NOT_CONFIRMED" };
    }
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== existing.version) {
      return { ok: false, status: 409, code: "VERSION_CONFLICT", current_version: existing.version };
    }

    const nowIso = new Date(now()).toISOString();
    const nextVersion = existing.version + 1;
    const categoryChanged = Boolean(nextCategory && nextCategory !== existing.category);
    const finalCategory = nextCategory || existing.category;
    const existingSensRank = SENSITIVITY_RANK[existing.sensitivity_level] ?? 1;
    const targetCatSens = CATEGORY_DEFAULT_SENSITIVITY[finalCategory] || existing.sensitivity_level;
    const targetCatRank = SENSITIVITY_RANK[targetCatSens] ?? 1;
    const finalSens = categoryChanged
      ? targetCatRank > existingSensRank
        ? targetCatSens
        : existing.sensitivity_level
      : existing.sensitivity_level;

    await appendTabRow("PRIVATE_VERSIONS", [
      generateId("ver"),
      existing.memory_id,
      String(existing.version),
      existing.value,
      nowIso,
      safeReason,
      safeApprovalId
    ]);
    // H-1: Update target row in MEMORIES (header-aware so 19-col v4 sheets keep all columns intact)
    const correctedRow = buildRowFromHeaders(
      existing.__headers,
      existing.__rawRow,
      {
        category: finalCategory,
        value: cleanVal,
        sensitivity_level: finalSens,
        version: String(nextVersion),
        last_verified_at: nowIso,
        updated_at: nowIso,
        updated_by: "owner_web",
        notes: safeReason || existing.__rawRow?.notes || ""
      },
      [
        existing.memory_id,
        finalCategory,
        existing.subject,
        existing.attribute,
        existing.key,
        cleanVal,
        existing.confirmation_status,
        finalSens,
        existing.is_revoked ? "TRUE" : "FALSE",
        String(nextVersion),
        existing.entity_id || "",
        nowIso,
        existing.source_label
      ]
    );
    await updateTabRow(existing.__tabName || "MEMORIES", existing.__rowNumber, correctedRow);
    await appendTabRow("AUDIT_LOG", [nowIso, "MEMORY_CORRECTED", existing.memory_id, String(nextVersion), safeApprovalId, safeReason]);
    invalidateCache(existing.__tabName || "MEMORIES");
    return {
      ok: true,
      status: 200,
      code: "MEMORY_CORRECTED",
      memory: { ...existing, category: finalCategory, sensitivity_level: finalSens, value: cleanVal, version: nextVersion, last_verified_at: nowIso }
    };
  }

  async function revokeMemory({ memoryId, reason = "", approved = false, approvalId = null } = {}) {
    if (!approved) {
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED" };
    }
    const safeReason = validateSafeMetadata(reason || "owner_revoke");
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const memories = await loadNormalizedMemories();
    const existing = memories.find((m) => m.memory_id === memoryId);
    if (!existing) {
      return { ok: false, status: 404, code: "MEMORY_NOT_FOUND" };
    }
    const nowIso = new Date(now()).toISOString();
    await appendTabRow("PRIVATE_VERSIONS", [
      generateId("ver"),
      existing.memory_id,
      String(existing.version),
      existing.value,
      nowIso,
      `REVOKED:${safeReason}`,
      safeApprovalId
    ]);
    // H-1: Update target row in MEMORIES with is_revoked=TRUE (header-aware for 19-col v4 sheets)
    const revokedRow = buildRowFromHeaders(
      existing.__headers,
      existing.__rawRow,
      {
        is_revoked: "TRUE",
        confirmation_status: "revoked",
        last_verified_at: nowIso,
        updated_at: nowIso,
        updated_by: "owner_web",
        notes: safeReason || existing.__rawRow?.notes || ""
      },
      [
        existing.memory_id,
        existing.category,
        existing.subject,
        existing.attribute,
        existing.key,
        existing.value,
        existing.confirmation_status,
        existing.sensitivity_level,
        "TRUE",
        String(existing.version),
        existing.entity_id || "",
        nowIso,
        existing.source_label
      ]
    );
    await updateTabRow(existing.__tabName || "MEMORIES", existing.__rowNumber, revokedRow);
    await appendTabRow("AUDIT_LOG", [nowIso, "MEMORY_REVOKED", existing.memory_id, "", safeApprovalId, safeReason]);
    invalidateCache(existing.__tabName || "MEMORIES");
    return { ok: true, status: 200, code: "MEMORY_REVOKED", memory: { ...existing, is_revoked: true } };
  }

  return {
    backend: "google_live_sheets",
    retrieveContext,
    listMemories,
    listCandidates,
    listConflicts,
    createCandidate,
    importSelectedBatch,
    reviewCandidate,
    correctMemory,
    revokeMemory,
    async getMemoryById(memoryId) {
      const memories = await loadNormalizedMemories();
      return memories.find((m) => m.memory_id === memoryId) || null;
    },
    async getVersions(memoryId) {
      const rows = await readTabRows("PRIVATE_VERSIONS", { optional: true });
      return rows.filter((r) => String(r.memory_id || "") === memoryId);
    },
    getSchemaSummary() {
      return { backend: "google_live_sheets", sheetCount: MEMORY_CORE_SHEETS.length };
    },
    getAuditLogs() {
      return auditLogs.map((e) => ({ ...e }));
    }
  };
}
