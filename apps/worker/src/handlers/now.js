import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export const POSTPONE_LIMIT = 3;
const MAX_RANGE_DAYS = 370;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const STATE_KEYS = new Set(["plan", "wishes", "firsts", "wants", "rewards", "timer", "day_start"]);

export function defaultNowState() {
  return {
    plan: { w: 50, r: 10 },
    wishes: [],
    firsts: [],
    wants: [],
    rewards: {},
    timer: null,
    day_start: 0,
    seen: null
  };
}

// Minutes after midnight at which the owner's day begins. 00:00 keeps calendar days.
const MAX_DAY_START = 720;

function kstDateString(ms, dayStart = 0) {
  return new Date(ms + 9 * 60 * 60 * 1000 - dayStart * 60 * 1000).toISOString().slice(0, 10);
}

function parseKstDateMs(value) {
  if (typeof value !== "string" || !DATE_KST_REGEX.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== value) return null;
  return ms;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isIntInRange(value, min, max) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isStringInRange(value, min, max) {
  return typeof value === "string" && value.length >= min && value.length <= max;
}

function hasOnlyKeys(obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key) || !allowed.has(key)) return false;
  }
  return true;
}

export function parseNowStateJson(raw) {
  if (!raw) return defaultNowState();
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return defaultNowState();
    const base = defaultNowState();
    const state = {
      plan: parsed.plan ?? base.plan,
      firsts: validateStateField("firsts", parsed.firsts) ? parsed.firsts : [],
      wishes: Array.isArray(parsed.wishes) ? parsed.wishes : base.wishes,
      wants: Array.isArray(parsed.wants) ? parsed.wants : base.wants,
      rewards: isPlainObject(parsed.rewards) ? parsed.rewards : base.rewards,
      timer: parsed.timer === undefined ? base.timer : parsed.timer,
      day_start: isIntInRange(parsed.day_start, 0, MAX_DAY_START) ? parsed.day_start : base.day_start,
      seen: isIntInRange(parsed.seen, 1, Number.MAX_SAFE_INTEGER) ? parsed.seen : base.seen
    };
    return state;
  } catch {
    return defaultNowState();
  }
}

async function ownerToday(store, ownerId, nowMs) {
  const current = await store.getNowState({ ownerId });
  return kstDateString(nowMs, parseNowStateJson(current?.data_json ?? null).day_start);
}

function validateStateField(key, value) {
  if (key === "day_start") return isIntInRange(value, 0, MAX_DAY_START);
  if (key === "plan") {
    if (!isPlainObject(value) || !hasOnlyKeys(value, new Set(["w", "r"]))) return false;
    return isIntInRange(value.w, 0, 180) && isIntInRange(value.r, 0, 60);
  }
  if (key === "firsts") {
    const keys = new Set(["t", "a"]);
    return Array.isArray(value) && value.length <= 40 && value.every((item) =>
      isPlainObject(item) && hasOnlyKeys(item, keys) &&
      isStringInRange(item.t, 1, 100) && Boolean(item.t.trim()) &&
      isStringInRange(item.a, 1, 40) && Boolean(item.a.trim()));
  }
  if (key === "wishes") {
    if (!Array.isArray(value) || value.length > 30) return false;
    for (const item of value) {
      if (!isPlainObject(item) || !hasOnlyKeys(item, new Set(["t", "w"]))) return false;
      if (!isStringInRange(item.t, 1, 80)) return false;
      if (!Array.isArray(item.w) || item.w.length > 20) return false;
      if (!item.w.every((word) => isStringInRange(word, 1, 20))) return false;
    }
    return true;
  }
  if (key === "wants") {
    if (!Array.isArray(value) || value.length > 4) return false;
    return value.every((item) => isStringInRange(item, 1, 40));
  }
  if (key === "rewards") {
    if (!isPlainObject(value)) return false;
    const keys = Object.keys(value);
    if (keys.length > 200) return false;
    for (const k of keys) {
      if (FORBIDDEN_KEYS.has(k) || !isStringInRange(k, 1, 200)) return false;
      const entry = value[k];
      if (!isPlainObject(entry) || !hasOnlyKeys(entry, new Set(["t", "m"]))) return false;
      if (!isStringInRange(entry.t, 1, 40) || !isIntInRange(entry.m, 1, 600)) return false;
    }
    return true;
  }
  if (key === "timer") {
    if (value === null) return true;
    if (!isPlainObject(value)) return false;
    try {
      return JSON.stringify(value).length <= 4096;
    } catch {
      return false;
    }
  }
  return false;
}

function cloneSafeRewards(obj) {
  const out = Object.create(null);
  for (const k of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = { t: obj[k].t, m: obj[k].m };
  }
  return out;
}

function cloneStateField(key, value) {
  if (key === "plan") return { w: value.w, r: value.r };
  if (key === "firsts") return value.map(({ t, a }) => ({ t, a }));
  if (key === "wishes") return value.map((item) => ({ t: item.t, w: [...item.w] }));
  if (key === "wants") return [...value];
  if (key === "rewards") return cloneSafeRewards(value);
  if (key === "timer") return value === null ? null : JSON.parse(JSON.stringify(value));
  return value;
}

const EVENT_FIELDS = {
  done: new Set(["id", "kind", "task_id", "title", "minutes", "counts_today", "left_count"]),
  spend: new Set(["id", "kind", "title", "minutes"]),
  postpone: new Set(["id", "kind", "task_id", "title", "left_count"]),
  reason: new Set(["id", "kind", "task_id", "title", "reason"])
};

function validateEventBody(data) {
  if (!isPlainObject(data)) return { ok: false };
  if (!isStringInRange(data.id, 1, 64) || !UUID_REGEX.test(data.id)) return { ok: false };
  const kind = data.kind;
  if (typeof kind !== "string" || !Object.hasOwn(EVENT_FIELDS, kind)) return { ok: false };
  if (!hasOnlyKeys(data, EVENT_FIELDS[kind])) return { ok: false };
  if (!isStringInRange(data.title, 1, 1024)) return { ok: false };

  const base = {
    id: data.id,
    kind,
    task_id: null,
    title: data.title,
    minutes: 0,
    counts_today: 0,
    left_count: null,
    reason: ""
  };

  if (kind === "done") {
    if (!isStringInRange(data.task_id, 1, 200)) return { ok: false };
    if (!isIntInRange(data.minutes, 0, 600)) return { ok: false };
    if (typeof data.counts_today !== "boolean") return { ok: false };
    if (data.left_count !== undefined && !isIntInRange(data.left_count, 0, 500)) return { ok: false };
    base.task_id = data.task_id;
    base.minutes = data.minutes;
    base.counts_today = data.counts_today ? 1 : 0;
    base.left_count = data.left_count === undefined ? null : data.left_count;
    return { ok: true, event: base };
  }

  if (kind === "spend") {
    if (!isIntInRange(data.minutes, 1, 600)) return { ok: false };
    base.minutes = data.minutes;
    return { ok: true, event: base };
  }

  if (kind === "postpone") {
    if (!isStringInRange(data.task_id, 1, 200)) return { ok: false };
    if (data.left_count !== undefined && !isIntInRange(data.left_count, 0, 500)) return { ok: false };
    base.task_id = data.task_id;
    base.left_count = data.left_count === undefined ? null : data.left_count;
    return { ok: true, event: base };
  }

  if (kind === "reason") {
    if (!isStringInRange(data.task_id, 1, 200)) return { ok: false };
    if (!isStringInRange(data.reason, 1, 200)) return { ok: false };
    base.task_id = data.task_id;
    base.reason = data.reason;
    return { ok: true, event: base };
  }

  return { ok: false };
}

function methodNotAllowed(requestId) {
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

function unavailable(requestId) {
  return jsonResponse({ ok: false, code: "NOW_UNAVAILABLE", request_id: requestId }, { status: 503, requestId });
}

export async function handleNowGet({ method, requestId, url, nowFn, store, ownerId }) {
  if (method !== "GET") return methodNotAllowed(requestId);
  let today;
  try {
    today = await ownerToday(store, ownerId, nowFn());
  } catch {
    return unavailable(requestId);
  }
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");
  const fromDay = fromParam === null ? today : fromParam;
  const toDay = toParam === null ? today : toParam;
  const fromMs = parseKstDateMs(fromDay);
  const toMs = parseKstDateMs(toDay);
  if (fromMs === null || toMs === null || fromMs > toMs || (toMs - fromMs) / 86_400_000 > MAX_RANGE_DAYS) {
    return jsonResponse({ ok: false, code: "INVALID_RANGE", request_id: requestId }, { status: 400, requestId });
  }
  try {
    const snap = await store.getNowSnapshot({ ownerId, fromDay, toDay, todayKst: today });
    return jsonResponse(
      {
        ok: true,
        today,
        version: snap.version,
        state: parseNowStateJson(snap.data_json),
        bank_minutes: snap.bank_minutes,
        postponed_today: snap.postponed_today,
        postpone_limit: POSTPONE_LIMIT,
        days: snap.days,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch {
    return unavailable(requestId);
  }
}

export async function handleNowStatePatch({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "PATCH") return methodNotAllowed(requestId);
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const body = parsed.data;
  if (!isPlainObject(body) || !isIntInRange(body.expected_version, 0, Number.MAX_SAFE_INTEGER) || !isPlainObject(body.changes)) {
    return jsonResponse({ ok: false, code: "INVALID_NOW_STATE", request_id: requestId }, { status: 400, requestId });
  }
  const changes = body.changes;
  const changeKeys = Object.keys(changes);
  for (const key of changeKeys) {
    if (FORBIDDEN_KEYS.has(key) || !STATE_KEYS.has(key) || !validateStateField(key, changes[key])) {
      return jsonResponse({ ok: false, code: "INVALID_NOW_STATE", request_id: requestId }, { status: 400, requestId });
    }
  }
  try {
    const current = await store.getNowState({ ownerId });
    const currentVersion = current ? Number(current.version) : 0;
    const currentState = parseNowStateJson(current?.data_json ?? null);
    if (currentVersion !== body.expected_version) {
      return jsonResponse(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          version: currentVersion,
          state: currentState,
          request_id: requestId
        },
        { status: 409, requestId }
      );
    }
    const nextState = {
      plan: currentState.plan,
      firsts: currentState.firsts,
      wishes: currentState.wishes,
      wants: currentState.wants,
      rewards: currentState.rewards,
      timer: currentState.timer,
      day_start: currentState.day_start,
      seen: currentState.seen
    };
    for (const key of changeKeys) {
      nextState[key] = cloneStateField(key, changes[key]);
    }
    const nowIso = new Date(nowFn()).toISOString();
    const saved = await store.saveNowState({
      ownerId,
      expectedVersion: body.expected_version,
      dataJson: JSON.stringify(nextState),
      nowIso
    });
    if (!saved.ok) {
      return jsonResponse(
        {
          ok: false,
          code: "VERSION_CONFLICT",
          version: saved.version,
          state: parseNowStateJson(saved.data_json),
          request_id: requestId
        },
        { status: 409, requestId }
      );
    }
    return jsonResponse(
      {
        ok: true,
        version: saved.version,
        state: parseNowStateJson(saved.data_json),
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch {
    return unavailable(requestId);
  }
}

const AWAY_DAYS = 2;

// Records an opening of the app. After two or more days away the old time is kept
// until the owner restarts, so every device shows the same greeting.
export async function handleNowSeen({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "POST") return methodNotAllowed(requestId);
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  if (!isPlainObject(parsed.data) || typeof parsed.data.restart !== "boolean") {
    return jsonResponse({ ok: false, code: "INVALID_NOW_SEEN", request_id: requestId }, { status: 400, requestId });
  }
  try {
    const now = nowFn();
    const current = await store.getNowState({ ownerId });
    const { seen, day_start } = parseNowStateJson(current?.data_json ?? null);
    const day = (ms) => parseKstDateMs(kstDateString(ms, day_start)) / 86_400_000;
    if (!parsed.data.restart && seen !== null && day(now) - day(seen) >= AWAY_DAYS) {
      return jsonResponse({ ok: true, away: true, seen, request_id: requestId }, { status: 200, requestId });
    }
    await store.saveNowSeen({ ownerId, seen: now, nowIso: new Date(now).toISOString() });
    return jsonResponse({ ok: true, away: false, seen: now, request_id: requestId }, { status: 200, requestId });
  } catch {
    return unavailable(requestId);
  }
}

export async function handleNowEventsPost({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "POST") return methodNotAllowed(requestId);
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const validated = validateEventBody(parsed.data);
  if (!validated.ok) {
    return jsonResponse({ ok: false, code: "INVALID_NOW_EVENT", request_id: requestId }, { status: 400, requestId });
  }
  try {
    const nowMs = nowFn();
    const today = await ownerToday(store, ownerId, nowMs);
    const nowIso = new Date(nowMs).toISOString();
    const result = await store.recordNowEvent({
      ownerId,
      event: validated.event,
      todayKst: today,
      nowIso,
      postponeLimit: POSTPONE_LIMIT
    });
    if (!result.ok) {
      return jsonResponse({ ok: false, code: result.code, request_id: requestId }, { status: result.status, requestId });
    }
    const payload = {
      ok: true,
      event: result.event,
      bank_minutes: result.bank_minutes,
      postponed_today: result.postponed_today,
      request_id: requestId
    };
    if (result.replayed) payload.replayed = true;
    return jsonResponse(payload, { status: result.status, requestId });
  } catch {
    return unavailable(requestId);
  }
}

export async function handleNowEventUndo({ method, requestId, match, nowFn, store, ownerId }) {
  if (method !== "POST") return methodNotAllowed(requestId);
  let eventId;
  try {
    eventId = decodeURIComponent(match[1]);
  } catch {
    return jsonResponse({ ok: false, code: "NOW_EVENT_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
  }
  if (!eventId) {
    return jsonResponse({ ok: false, code: "NOW_EVENT_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
  }
  try {
    const nowMs = nowFn();
    const today = await ownerToday(store, ownerId, nowMs);
    const nowIso = new Date(nowMs).toISOString();
    const result = await store.undoNowEvent({ ownerId, eventId, todayKst: today, nowIso });
    if (!result.ok) {
      return jsonResponse({ ok: false, code: result.code, request_id: requestId }, { status: result.status, requestId });
    }
    return jsonResponse(
      {
        ok: true,
        event: result.event,
        bank_minutes: result.bank_minutes,
        postponed_today: result.postponed_today,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch {
    return unavailable(requestId);
  }
}
