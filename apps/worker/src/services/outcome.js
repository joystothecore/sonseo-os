// What is written down when a request goes wrong. Only fixed words and codes are kept:
// no ids, no text the owner wrote, and no error messages, which can carry either.

const CODE = /^[A-Z0-9_]{1,80}$/;
// A page without a preview is an answer about that page, not a fault here.
const NOT_FAULTS = new Set(["PREVIEW_NONE"]);

// Every fixed part of a route in app.js. Anything else in a path is an id.
const WORDS = new Set((
  "api health webhook telegram chat sessions latest briefing goals tasks prioritized decompose done " +
  "recovery outcome dialogue choose feedback proactive prefs daily today handoff decision morning start " +
  "suggest core-task status condition goal-check evening review timer history now state seen events undo " +
  "schedule move complete update archive unarchive reopen reorder delete approvals approve reject cancel " +
  "notifications test dispatch snooze acknowledge memos places files preview restore memory search list views " +
  "candidates import conflicts correct revoke m5 shared-profile context-packages context-package backup export " +
  "verify m4 readiness usage ai external action extract call memo email delivery-status schedule-slot " +
  "route-preview router patterns local-batch"
).split(" "));

export function routeOf(method, pathname) {
  const verb = /^[A-Z]{3,7}$/.test(method) ? method : "OTHER";
  const parts = String(pathname).split("/").filter(Boolean).slice(0, 8);
  return `${verb} /${parts.map((part) => (WORDS.has(part) ? part : ":id")).join("/")}`;
}

const bodies = new WeakMap();
export function noteBody(response, body) {
  bodies.set(response, body);
  return response;
}

// The code to keep for this response, or null when nothing went wrong.
export function faultOf(response) {
  const body = bodies.get(response);
  if (response.status < 500 && body?.degraded !== true) return null;
  const code = body?.error_code || body?.code;
  if (NOT_FAULTS.has(code)) return null;
  if (!code) return response.status < 500 ? "DEGRADED" : `HTTP_${response.status}`;
  return CODE.test(code) ? code : "UNKNOWN_CODE";
}

export function kindOf(err) {
  const name = String(err?.name || "");
  if (/D1_|SQLITE/.test(String(err?.message || ""))) return "INTERNAL_D1";
  if (name === "AbortError" || name === "TimeoutError") return "INTERNAL_TIMEOUT";
  if (["TypeError", "ReferenceError", "RangeError", "SyntaxError"].includes(name)) return "INTERNAL_TYPE";
  return "INTERNAL_OTHER";
}

// Function, file and line of the first frame. The message above the frames is left out.
export function placeOf(err) {
  const message = String(err?.message || "");
  const stack = String(err?.stack || "");
  const start = stack.indexOf(message);
  if (start < 0) return "unknown";
  const frames = stack.slice(start + message.length);
  return (frames.match(/^\s*at (.+)$/m)?.[1] || "unknown").slice(0, 160);
}
