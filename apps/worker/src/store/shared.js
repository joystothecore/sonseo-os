// Small helpers used by more than one part of the store.

export function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function safeParseJson(raw, fallback) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

// Keep the comparison token distinct even under a fixed or low-resolution clock.
export function nextTimestamp(previous, nowIso) {
  return new Date(Math.max(Date.parse(nowIso), Date.parse(previous) + 1)).toISOString();
}

export function versionConflict() {
  return { ok: false, status: 409, code: "VERSION_CONFLICT" };
}
