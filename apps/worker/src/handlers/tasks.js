import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handlePrioritizedTasks({ method, requestId, core, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const pri = await core.prioritizeTasks({ ownerId });
  return jsonResponse({ ...pri, request_id: requestId }, { status: 200, requestId });
}

export async function handleDecomposeTask({ method, requestId, request, core }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const dec = core.decomposeTask({
    title: parsed.data.title,
    priority: parsed.data.priority || "normal",
    blockerReason: parsed.data.blocker_reason ?? null
  });
  return jsonResponse({ ...dec, request_id: requestId }, { status: dec.status, requestId });
}

export async function handleDoneTasks({ method, requestId, url, runtime }) {
  const reply = (status, body) => jsonResponse({ ...body, request_id: requestId }, { status, requestId });
  if (method !== "GET") return reply(405, { ok: false, code: "METHOD_NOT_ALLOWED" });
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (!validDate(from) || !validDate(to) || span < 0 || span > 45) return reply(400, { ok: false, code: "INVALID_DATE_RANGE" });
  try {
    return reply(200, { ok: true, tasks: await runtime.calendarTasks.listDoneTasks({ from, to }) });
  } catch (err) {
    return reply(502, { ok: false, code: err?.taskCode || err?.code || "GOOGLE_TASKS_READ_FAILED" });
  }
}

export async function handleTasks({ method, runtime, requestId, request, safeAudit, store }) {
  if (method === "GET") {
    try {
      const api = runtime.calendarTasks;
      const { tasks, archived } = api.listTaskBoard ? await api.listTaskBoard() : { tasks: await api.listOpenTasks(), archived: [] };
      return jsonResponse(
        { ok: true, degraded: false, count: tasks.length, tasks, archived, request_id: requestId },
        { status: 200, requestId }
      );
    } catch (err) {
      return jsonResponse(
        {
          ok: true,
          degraded: true,
          error_code: err?.taskCode || err?.code || "GOOGLE_TASKS_READ_FAILED",
          count: 0,
          tasks: [], archived: [],
          request_id: requestId
        },
        { status: 200, requestId }
      );
    }
  }
  if (method === "POST") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    if (parsed.data.approval_confirmed !== true) {
      return jsonResponse({ ok: false, code: "APPROVAL_REQUIRED", request_id: requestId }, { status: 403, requestId });
    }
    const title = String(parsed.data.title ?? "").trim();
    if (!title) {
      return jsonResponse({ ok: false, code: "EMPTY_TASK_TITLE", request_id: requestId }, { status: 400, requestId });
    }
    if ([...title].length > 160) {
      return jsonResponse({ ok: false, code: "TASK_TITLE_TOO_LONG", request_id: requestId }, { status: 400, requestId });
    }
    const dueDate = parsed.data.due_date ? String(parsed.data.due_date).trim() : "";
    if (dueDate && dueDate !== "today" && dueDate !== "unscheduled" && !DATE_KST_REGEX.test(dueDate)) {
      return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    const dueTime = parsed.data.due_time ? String(parsed.data.due_time).trim() : null;
    if (dueTime && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(dueTime)) {
      return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    if ("duration_min" in parsed.data && !validDuration(parsed.data.duration_min)) {
      return jsonResponse({ ok: false, code: "INVALID_TASK_DURATION", request_id: requestId }, { status: 400, requestId });
    }
    const idempotencyKey = request.headers.get("Idempotency-Key") ?? parsed.data.idempotency_key;
    if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
      return jsonResponse({ ok: false, code: "INVALID_TASK_KEY", request_id: requestId }, { status: 400, requestId });
    }
    const created = await runtime.calendarTasks.addApprovedTask({
      title,
      priority: parsed.data.priority === "high" ? "high" : "normal",
      dueDate: dueDate || (dueTime ? "today" : "unscheduled"),
      dueTime,
      notes: parsed.data.notes ?? "",
      rank: parsed.data.rank, starred: parsed.data.starred, deadline: parsed.data.deadline,
      parentId: parsed.data.parent_id,
      ...("duration_min" in parsed.data && { durationMin: parsed.data.duration_min }),
      approvalId: `owner_web_${requestId}`,
      idempotencyKey
    });
    await safeAudit(store, {
      layer: "WORKER_API",
      requestId,
      action: "TASK_CREATE",
      decision: created.ok ? "ALLOW" : "DENY",
      code: created.code
    });
    return jsonResponse(
      { ...created, request_id: requestId },
      { status: created.ok ? (created.deduplicated ? 200 : 201) : 400, requestId }
    );
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}

function validDuration(value) {
  return value === null || (Number.isInteger(value) && value >= 5 && value <= 600);
}

const validDate = (date) => {
  if (typeof date !== "string" || !DATE_KST_REGEX.test(date) || date.startsWith("0000")) return false;
  const ms = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date);
};

// The deadline may only change together with a snapshot that names the old one.
function validExpected(data, updates = true) {
  const snapshot = data.expected;
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  const scheduleKeys = ["due_date", "due_time", "duration_min"];
  if (!scheduleKeys.every(key => Object.hasOwn(snapshot, key)) ||
      (updates && !scheduleKeys.some(key => Object.hasOwn(data, key)))) return false;
  const dated = Object.hasOwn(snapshot, "deadline");
  if (dated && snapshot.deadline !== null && !validDate(snapshot.deadline)) return false;
  if (["title", "notes", "rank", "starred", ...(dated ? [] : ["deadline"])].some(key => Object.hasOwn(data, key))) return false;
  const { due_date: date, due_time: time, duration_min: duration } = snapshot;
  if (date !== "unscheduled" && !validDate(date)) return false;
  return validDuration(duration) &&
    (time === null || (typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)));
}

export async function handleTaskAction({ method, requestId, taskActionMatch, request, runtime, safeAudit, store }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const taskId = decodeURIComponent(taskActionMatch[1]);
  const verb = taskActionMatch[2];
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) {
    return jsonResponse({ ok: false, code: "INVALID_TASK_ID", request_id: requestId }, { status: 400, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  if (parsed.data.approval_confirmed !== true) {
    return jsonResponse({ ok: false, code: "APPROVAL_REQUIRED", request_id: requestId }, { status: 403, requestId });
  }
  if (verb === "update") {
    if ("expected" in parsed.data && !validExpected(parsed.data)) {
      return jsonResponse({ ok: false, code: "INVALID_TASK_EXPECTED", request_id: requestId }, { status: 400, requestId });
    }
    if ("duration_min" in parsed.data && !validDuration(parsed.data.duration_min)) {
      return jsonResponse({ ok: false, code: "INVALID_TASK_DURATION", request_id: requestId }, { status: 400, requestId });
    }
    if (typeof runtime.calendarTasks.updateTask !== "function") {
      return jsonResponse({ ok: false, code: "TASK_UPDATE_UNSUPPORTED", request_id: requestId }, { status: 501, requestId });
    }
    const title = String(parsed.data.title ?? "").trim();
    if ("title" in parsed.data && !title) {
      return jsonResponse({ ok: false, code: "EMPTY_TASK_TITLE", request_id: requestId }, { status: 400, requestId });
    }
    const dueDate = parsed.data.due_date ? String(parsed.data.due_date).trim() : "";
    if (dueDate && dueDate !== "today" && dueDate !== "unscheduled" && !DATE_KST_REGEX.test(dueDate)) {
      return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    const dueTime = parsed.data.due_time ? String(parsed.data.due_time).trim() : null;
    if (dueTime && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(dueTime)) {
      return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", request_id: requestId }, { status: 400, requestId });
    }
    const updated = await runtime.calendarTasks.updateTask({
      taskId,
      ...editFields(parsed.data),
      ...("title" in parsed.data && { title }),
      ...("due_date" in parsed.data && { dueDate: dueDate || null }),
      ...("due_time" in parsed.data && { dueTime }),
      approvalId: `owner_web_${requestId}`
    });
    await safeAudit(store, {
      layer: "WORKER_API",
      requestId,
      action: "TASK_UPDATE",
      decision: updated.ok ? "ALLOW" : "DENY",
      code: updated.code
    });
    return jsonResponse({ ...updated, request_id: requestId }, { status: updated.ok ? 200 : 400, requestId });
  }

  const action = runtime.calendarTasks[verb + "Task"];
  if (typeof action !== "function") {
    return jsonResponse({ ok: false, code: "TASK_ACTION_UNSUPPORTED", request_id: requestId }, { status: 501, requestId });
  }
  const guarded = ["archive", "unarchive", "delete"].includes(verb) && "expected" in parsed.data;
  if (guarded && !validExpected(parsed.data, false)) {
    return jsonResponse({ ok: false, code: "INVALID_TASK_EXPECTED", request_id: requestId }, { status: 400, requestId });
  }
  const done = await action.call(runtime.calendarTasks, {
    ...(guarded && { expected: snapshotFields(parsed.data.expected) }),
    ...(verb === "delete" && { whole: parsed.data.whole === true }),
    taskId, previousId: parsed.data.previous_id, approvalId: `owner_web_${requestId}`
  });
  await safeAudit(store, {
    layer: "WORKER_API", requestId, action: "TASK_" + verb.toUpperCase(),
    decision: done.ok ? "ALLOW" : "DENY", code: done.code
  });
  return jsonResponse({ ...done, request_id: requestId }, { status: done.ok ? 200 : 400, requestId });
}

function snapshotFields({ due_date: dueDate, due_time: dueTime, duration_min: durationMin, ...rest }) {
  return { dueDate, dueTime, durationMin, ...("deadline" in rest && { deadline: rest.deadline }) };
}

// Legacy clients echoed a truncated notes preview alongside the old form fields.
// A combined edit with those fields can explicitly opt in with notes_changed.
function editFields(data) {
  const fields = {};
  for (const key of ["rank", "starred", "deadline"]) if (key in data) fields[key] = data[key];
  const legacy = ["title", "due_date", "due_time"].every(key => key in data) && !Object.keys(fields).length;
  if ("notes" in data && (!legacy || data.notes_changed === true)) fields.notes = data.notes;
  // Schedule fields must not opt a legacy preview into a notes replacement.
  if ("duration_min" in data) fields.durationMin = data.duration_min;
  if ("expected" in data) {
    fields.expected = snapshotFields(data.expected);
  }
  return fields;
}
