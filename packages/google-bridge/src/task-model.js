import { sha256Hex } from "./validation.js";

const names = [null, "1순위", "2순위", "3순위", "보관함"];
const listsPath = "/users/@me/lists";
const encode = encodeURIComponent;
const path = list => "/lists/" + encode(list) + "/tasks";
const uncertain = "PROVIDER_WRITE_UNCERTAIN_NO_RETRY";
const failed = code => ({ ok: false, code, task: null });
const stop = code => { throw Object.assign(new Error(code), { taskCode: code }); };
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const stamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;
const star = /^★\s*/u;
const split = notes => (notes ?? "").split(/\r\n|\r|\n/);

function validDuration(value) {
  return Number.isInteger(value) && value >= 5 && value <= 600;
}

function metadata(line) {
  if (/^SONSEO OS (?:approved write|updated) \([^()\r\n]+\)$/.test(line)) return "header";
  const [key, ...parts] = line.split("=");
  const value = parts.join("=");
  if (key === "SONSEO_CREATE_KEY" && /^[a-f0-9]{64}$/.test(value)) return key;
  if (key === "SONSEO_TIME_KST" && time.test(value)) return key;
  if (key === "SONSEO_DURATION_MIN" && /^[1-9]\d{0,2}$/.test(value) && validDuration(Number(value))) return key;
  if (key === "SONSEO_PRIORITY" && /^[123]$/.test(value)) return key;
  if (key === "SONSEO_ARCHIVED_FROM" && /^[0-3]$/.test(value)) return key;
  if (key === "SONSEO_CREATED" && stamp.test(value) && Number.isFinite(Date.parse(value))) {
    const iso = value.includes(".") ? value : value.replace("Z", ".000Z");
    if (new Date(value).toISOString() === iso) return key;
  }
  return null;
}

function field(notes, key) {
  return split(notes).find(line => metadata(line) === key)?.slice(key.length + 1);
}

// Keep original line terminators, even when the memo mixes CRLF and LF.
function rewrite(notes, key, value) {
  const replacement = value == null ? "" : key + "=" + value;
  let found = false;
  const result = notes.replace(/([^\r\n]*)(\r\n|\r|\n|$)/g, (full, line, ending) => {
    if (metadata(line) !== key) return full;
    if (found || !replacement) return "";
    found = true;
    return replacement + ending;
  });
  return found || !replacement ? result : replacement + (notes ? "\n" + notes : "");
}

function userNotes(notes) {
  return (notes ?? "").replace(/([^\r\n]*)(\r\n|\r|\n|$)/g,
    (full, line) => metadata(line) ? "" : full);
}

function dateString(date) {
  if (!date) return null;
  const { year, month, day } = date;
  if (![year, month, day].every(n => Number.isInteger(n) && n > 0 && n <= 9999)) return null;
  const ymd = [String(year).padStart(4, "0"), ...[month, day].map(n => String(n).padStart(2, "0"))].join("-");
  const ms = Date.parse(ymd + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(ymd) ? ymd : null;
}

function calendarDate(value) {
  const [year, month, day] = String(value).split("-").map(Number);
  const date = { year, month, day };
  if (!value || dateString(date) !== value) stop("INVALID_DATE_FORMAT");
  return date;
}

function present(row, slot, extractTime) {
  const title = row.title ?? "";
  const rank = row.parent ? Number(field(row.notes, "SONSEO_PRIORITY") || 0)
    : slot === 4 ? Number(field(row.notes, "SONSEO_ARCHIVED_FROM") || 0) : slot;
  return {
    id: row.id, title: title.replace(star, ""), starred: star.test(title),
    rank, priority: rank === 1 ? "high" : "normal", status: row.status || "needsAction",
    dueDate: row.due?.slice(0, 10) || "unscheduled", dueTime: extractTime(row),
    durationMin: Number(field(row.notes, "SONSEO_DURATION_MIN")) || null,
    deadline: dateString(row.deadline?.date), notes: userNotes(row.notes),
    parentId: row.parent || null, position: row.position ?? null,
    createdAt: field(row.notes, "SONSEO_CREATED") || null, updatedAt: row.updated ?? null,
    archived: slot === 4
  };
}

function changes(row, input, today, initialNotes) {
  const body = {};
  const { title, starred, dueDate, deadline, dueTime, rank } = input;
  if (rank !== undefined && ![0, 1, 2, 3].includes(rank)) stop("INVALID_TASK_RANK");
  if (starred !== undefined && typeof starred !== "boolean") stop("INVALID_TASK_STAR");
  if (title !== undefined || starred !== undefined) {
    if (title !== undefined && (typeof title !== "string" || !title.trim())) stop("EMPTY_TASK_TITLE");
    const text = title === undefined ? row.title.replace(star, "") : title.trim().replace(star, "");
    if (!text) stop("EMPTY_TASK_TITLE");
    const original = row.title.replace(star, "");
    const unchanged = text === original.trim();
    if (!unchanged && [...text].length > 160) stop("TASK_TITLE_TOO_LONG");
    const marked = starred ?? (star.test(row.title) || star.test(title));
    if (!unchanged || marked !== star.test(row.title)) {
      body.title = (marked ? "★ " : "") + (unchanged ? original : text);
    }
  }
  if (dueDate !== undefined) {
    const date = dueDate === "today" ? today : dueDate;
    if (date && date !== "unscheduled") calendarDate(date);
    body.due = date && date !== "unscheduled" ? date + "T00:00:00.000Z" : null;
  }
  if (deadline !== undefined) body.deadline = deadline === null ? {} : { date: calendarDate(deadline) };
  let notes = initialNotes ?? row.notes ?? "";
  if (input.notes !== undefined) {
    if (typeof input.notes !== "string" || split(input.notes).some(metadata)) stop("INVALID_TASK_NOTES");
    const lines = split(notes).filter(metadata);
    if (input.notes) lines.push(input.notes);
    notes = lines.join("\n");
  }
  if (dueTime !== undefined) {
    if (dueTime !== null && !time.test(dueTime)) stop("INVALID_TIME_FORMAT");
    notes = rewrite(notes, "SONSEO_TIME_KST", dueTime);
  }
  if (row.parent && rank !== undefined) notes = rewrite(notes, "SONSEO_PRIORITY", rank || null);
  if (notes !== (row.notes ?? "")) body.notes = notes;
  return body;
}

export function taskModel({ request, defaultList, extractTime, now, today, memory = {} }) {
  const view = (row, slot) => present(row, slot, extractTime);

  async function pages(endpoint, options = {}) {
    const query = new URLSearchParams({ maxResults: "100", ...options });
    const seen = new Set(), rows = [];
    while (true) {
      const response = await request(endpoint + "?" + query, { method: "GET" });
      if (!response.ok) stop("GOOGLE_TASKS_READ_FAILED");
      const page = await response.json();
      if (!page || typeof page !== "object" || Array.isArray(page) ||
          (page.items !== undefined && !Array.isArray(page.items))) stop("GOOGLE_TASKS_READ_FAILED");
      for (const item of page.items ?? []) {
        if (!item?.id) stop("GOOGLE_TASKS_READ_FAILED");
        rows.push(item);
      }
      const next = page.nextPageToken;
      if (next === undefined || next === "") return rows;
      if (!next || typeof next !== "string" || seen.has(next)) stop("GOOGLE_TASKS_READ_FAILED");
      seen.add(next);
      query.set("pageToken", next);
    }
  }

  async function discover() {
    const lists = await pages(listsPath);
    return names.map((name, slot) => slot ? lists.find(list => list.title === name)?.id : defaultList);
  }

  async function send(endpoint, method, body, etag) {
    if (body?.notes && [...body.notes].length > 8192) stop("TASK_NOTES_TOO_LONG");
    let res;
    try {
      res = await request(endpoint, { method, body, headers: etag ? { "If-Match": etag } : {} });
    } catch { stop(uncertain); }
    if (res.status === 412) stop("TASK_CONFLICT");
    if (res.status === 400 && body?.deadline?.date) stop("TASK_DEADLINE_REJECTED_NOT_SAVED");
    if ([401, 403].includes(res.status)) stop("GOOGLE_TASKS_WRITE_FORBIDDEN");
    if (res.status === 404) stop("TASK_NOT_FOUND");
    if (!res.ok) stop(uncertain);
    if (method === "DELETE") return;
    const result = await res.json().catch(() => null);
    if (!result?.id) stop(uncertain);
    return result;
  }

  async function ensure(lists, slot) {
    if (lists[slot]) return lists[slot];
    try {
      return (await send(listsPath, "POST", { title: names[slot] })).id;
    } catch (error) {
      if (error.taskCode !== uncertain) throw error;
      const refreshed = await discover().catch(() => []);
      return refreshed[slot] || stop(uncertain);
    }
  }

  // With `ahead`, the lists known from last time are read while Google is asked which lists
  // there are. That answer still decides: when it differs, the right lists are read again.
  async function readAll(options, archive = true, ahead = false) {
    const read = lists => Promise.all(lists.map(async (list, slot) => {
      if (!list || (!archive && slot === 4)) return [];
      const rows = await pages(path(list), options);
      return rows.filter(row => !row.deleted).map(row => ({ row, list, slot }));
    }));
    const known = ahead ? memory.lists : null;
    const early = known && read(known);
    early?.catch(() => {});
    const lists = await discover();
    memory.lists = lists;
    const same = known && lists.every((list, slot) => list === known[slot]);
    return { lists, entries: (await (same ? early : read(lists))).flat() };
  }

  async function board(archive = true) {
    const { entries } = await readAll({ showCompleted: "false", showHidden: "false" }, archive, true);
    const tasks = [], archived = [];
    // Morning fallback consumes the first candidate. Keep sibling order within each list.
    const order = [3, 0, 1, 2, 4];
    entries.sort((a, b) => order[a.slot] - order[b.slot]);
    for (const { row, slot } of entries) {
      if (row.status !== "completed" && !row.hidden) (slot === 4 ? archived : tasks).push(view(row, slot));
    }
    return { tasks, archived };
  }

  // Finished tasks whose date falls in the range, for drawing what was done on the calendar.
  async function done({ from, to }) {
    const pad = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 86400000).toISOString();
    const { entries } = await readAll({ showCompleted: "true", showHidden: "true", dueMin: pad(from, -1), dueMax: pad(to, 2) }, false, true);
    return entries
      .filter(({ row }) => row.status === "completed" && !row.parent)
      .map(({ row, slot }) => view(row, slot))
      .filter(task => task.dueDate >= from && task.dueDate <= to);
  }

  async function create(input) {
    const key = String(input.idempotencyKey ?? "").trim();
    if (!key) stop("IDEMPOTENCY_KEY_REQUIRED");
    if (!input.title) stop("EMPTY_TASK_TITLE");
    if (input.parentId != null && (typeof input.parentId !== "string" || !input.parentId.trim())) stop("INVALID_TASK_PARENT");
    if (input.durationMin != null && !validDuration(input.durationMin)) stop("INVALID_TASK_DURATION");
    const marker = "SONSEO_CREATE_KEY=" + await sha256Hex(key);
    const { lists, entries } = await readAll({ showHidden: "true", showCompleted: "true",
      updatedMin: new Date(now() - 86400000).toISOString() });
    const existing = entries.find(({ row }) => split(row.notes).includes(marker));
    if (existing) return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", task: view(existing.row, existing.slot) };
    let slot = input.rank ?? (input.priority === "high" ? 1 : 0);
    if (input.parentId) {
      const parent = (await readAll({ showCompleted: "false" })).entries.find(e => e.row.id === input.parentId);
      if (!parent || parent.row.parent || parent.slot === 4 || parent.row.status === "completed") stop("INVALID_TASK_PARENT");
      slot = parent.slot;
    }
    const meta = ["SONSEO OS approved write (" + input.approvalId + ")", marker, "SONSEO_CREATED=" + new Date(now()).toISOString()];
    if (input.durationMin != null) meta.push("SONSEO_DURATION_MIN=" + input.durationMin);
    const body = changes({ title: "", parent: input.parentId }, { dueDate: "today", ...input }, today(), meta.join("\n"));
    if ([...body.notes].length > 8192) stop("TASK_NOTES_TOO_LONG");
    const dest = await ensure(lists, slot);
    const result = await send(path(dest) + (input.parentId ? "?parent=" + encode(input.parentId) : ""), "POST", body);
    const task = view({ ...body, parent: input.parentId, ...result, deadline: result.deadline }, slot);
    const warning = input.deadline && task.deadline !== input.deadline ? "TASK_DEADLINE_NOT_SAVED" : undefined;
    return { ok: true, code: "TASK_CREATED", warning, deduplicated: false, task: { ...task, approval_id: input.approvalId } };
  }

  async function act(verb, input) {
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(input.taskId ?? "")) stop("INVALID_TASK_ID");
    const { lists, entries } = await readAll({ showHidden: "true", showCompleted: "true" });
    const matches = entries.filter(e => e.row.id === input.taskId);
    if (matches.length > 1) stop("TASK_CONFLICT");
    const [found] = matches;
    if (!found) stop("TASK_NOT_FOUND");
    const { row, list, slot } = found;
    const url = item => path(list) + "/" + encode(item.id);
    const children = entries.filter(e => e.list === list && e.row.parent === row.id).map(e => e.row);
    if (verb === "complete") {
      const completed_ids = [];
      try {
        for (const item of [...children, row]) {
          if (item.status === "completed") continue;
          await send(url(item), "PATCH", { status: "completed" });
          completed_ids.push(item.id);
        }
      } catch (error) {
        return { ...failed(error.taskCode || uncertain), completed_ids, partial: completed_ids.length > 0 };
      }
      return { ok: true, code: "TASK_COMPLETED", task_id: row.id, completed_ids };
    }
    if (verb === "reopen") {
      const result = await send(url(row), "PATCH", { status: "needsAction" });
      return { ok: true, code: "TASK_REOPENED", task: view(result, slot) };
    }
    if (verb === "delete") {
      // A whole task goes only when the owner asked for exactly that, and only as they saw it.
      if (!row.parent || children.length) {
        if (input.whole !== true || !input.expected || row.parent) stop("TASK_DELETE_FORBIDDEN");
        const current = view(row, slot);
        if (row.status === "completed" || Object.keys(input.expected).some(key => current[key] !== input.expected[key])) {
          return failed("TASK_CHANGED");
        }
      }
      // Google does not promise what happens to subtasks, so they go first.
      for (const child of children) {
        try {
          await send(url(child), "DELETE", undefined, child.etag);
        } catch (error) {
          if (error.taskCode !== "TASK_NOT_FOUND") throw error;
        }
      }
      // Removing subtasks may give the parent a new etag.
      await send(url(row), "DELETE", undefined, children.length ? undefined : row.etag);
      return { ok: true, code: "TASK_DELETED", task_id: row.id };
    }
    if (verb === "reorder") {
      const prev = input.previousId;
      if (!row.parent || (prev !== null && (prev === row.id || !entries.some(e =>
        e.list === list && e.row.parent === row.parent && e.row.id === prev)))) stop("INVALID_TASK_SIBLING");
      const query = new URLSearchParams({ parent: row.parent });
      if (prev) query.set("previous", prev);
      const result = await send(url(row) + "/move?" + query, "POST");
      return { ok: true, code: "TASK_REORDERED", task: view(result, slot) };
    }

    const currentDay = today();
    if (verb === "update" && input.durationMin != null && !validDuration(input.durationMin)) {
      stop("INVALID_TASK_DURATION");
    }
    if (input.expected !== undefined) {
      const current = view(row, slot);
      if (row.status === "completed") return failed("TASK_CHANGED");
      const keys = ["dueDate", "dueTime", "durationMin", ...("deadline" in input.expected ? ["deadline"] : [])];
      // A lost response may leave the requested changes already applied.
      if (verb === "archive" && slot === 4) return { ok: true, code: "TASK_ARCHIVED", task: current };
      if (verb === "unarchive" && slot !== 4) return { ok: true, code: "TASK_UNARCHIVED", task: current };
      if (verb === "update" && slot === 4) return failed("TASK_CHANGED");
      const desired = { ...input };
      if (desired.dueDate === "today") desired.dueDate = currentDay;
      if (verb === "update" && keys.every(key => desired[key] === undefined || desired[key] === current[key])) {
        return { ok: true, code: "TASK_UPDATED", task: current };
      }
      if (keys.some(key => current[key] !== input.expected[key])) {
        return { ...failed("TASK_CHANGED"), task: current };
      }
    }
    const body = changes(row, input, currentDay);
    if (verb === "update" && input.durationMin !== undefined) {
      const notes = rewrite(body.notes ?? row.notes ?? "", "SONSEO_DURATION_MIN", input.durationMin);
      if (notes !== (row.notes ?? "")) body.notes = notes;
    }
    let target = slot;
    if (verb === "archive" || verb === "unarchive") {
      if (row.parent) stop("TASK_SUBTASK_ARCHIVE_FORBIDDEN");
      if ((verb === "archive") === (slot === 4)) stop("INVALID_ARCHIVE_STATE");
      target = slot === 4 ? view(row, slot).rank : 4;
      if (verb === "archive") body.notes = rewrite(row.notes ?? "", "SONSEO_ARCHIVED_FROM", slot);
    } else if (!row.parent && input.rank !== undefined) {
      if (slot === 4) body.notes = rewrite(body.notes ?? row.notes ?? "", "SONSEO_ARCHIVED_FROM", input.rank);
      else target = input.rank;
    }

    // An empty deadline clears it only via tasks.update. Avoid replacing a task
    // just to clear an already absent deadline.
    if (input.deadline === null && !row.deadline?.date) delete body.deadline;
    const changed = Object.keys(body).length > 0;

    let saved = row;
    if (changed) {
      if (!row.etag) stop("TASK_CONFLICT");
      if (body.deadline) {
        const replacement = Object.fromEntries(
          Object.entries({ ...row, ...body }).filter(([, value]) => value !== null)
        );
        saved = await send(url(row), "PUT", replacement, row.etag);
        const returned = saved.deadline?.date;
        if (input.deadline === null ? returned != null : dateString(returned) !== input.deadline) stop(uncertain);
      } else {
        const result = await send(url(row), "PATCH", body, row.etag);
        saved = { ...row, ...body, ...result };
      }
    }
    if (target !== slot) {
      let dest;
      try {
        dest = await ensure(lists, target);
        saved = await send(url(row) + "/move?destinationTasklist=" + encode(dest), "POST");
      } catch (error) {
        if (!changed) throw error;
        return { ...failed("TASK_SAVED_NOT_MOVED"), cause: error.taskCode || uncertain, task: view(saved, slot) };
      }
      // The destination determines rank now. Cleanup must never undo a successful move.
      if (verb === "unarchive" && saved.etag && field(saved.notes, "SONSEO_ARCHIVED_FROM")) {
        const notes = rewrite(saved.notes, "SONSEO_ARCHIVED_FROM", null);
        try {
          await send(path(dest) + "/" + encode(saved.id), "PATCH", { notes }, saved.etag);
          saved.notes = notes;
        } catch {
          // Keep the stale marker hidden. A later archive replaces it.
        }
      }
      if (children.length) {
        const after = await pages(path(dest), { showCompleted: "true", showHidden: "true" }).catch(() => null);
        if (!after) return { ...failed(uncertain), task_id: saved.id };
        const linked = new Set(after.filter(t => t.parent === saved.id).map(t => t.id));
        if (children.some(child => !linked.has(child.id))) {
          return { ...failed("TASK_SUBTASKS_DETACHED"), task_id: saved.id };
        }
      }
    }
    const code = { archive: "TASK_ARCHIVED", unarchive: "TASK_UNARCHIVED", update: "TASK_UPDATED" }[verb];
    return { ok: true, code, task: view(saved, target) };
  }

  const write = verb => async input => {
    if (!String(input.approvalId ?? "").trim()) return failed("APPROVAL_REQUIRED");
    try {
      return await (verb === "create" ? create(input) : act(verb, input));
    } catch (error) {
      return failed(error.taskCode || "GOOGLE_TASKS_READ_FAILED");
    }
  };
  return {
    listTaskBoard: () => board(),
    listDoneTasks: done,
    listOpenTasks: async () => (await board(false)).tasks,
    addApprovedTask: write("create"), updateTask: write("update"), completeTask: write("complete"),
    archiveTask: write("archive"), unarchiveTask: write("unarchive"), reopenTask: write("reopen"),
    deleteTask: write("delete"), reorderTask: write("reorder")
  };
}
