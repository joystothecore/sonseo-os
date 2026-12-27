// What more than one part of the Google bridge uses: Korean dates and times, ids, and cleaning text from outside.
import { neutralizeUntrustedText } from "../validation.js";

export const KST_OFFSET_MS = 9 * 3600 * 1000;

export function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function toKstDateString(nowMs = Date.now()) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function resolveDateKst(dateKst, nowMs) {
  const s = String(dateKst ?? "today").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return toKstDateString(nowMs);
}

export function addDaysYmd(ymd, deltaDays) {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return ymd;
  return new Date(ms + deltaDays * 86400_000).toISOString().slice(0, 10);
}

export function toKstHHMM(isoString) {
  if (!isoString) return "09:00";
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return "09:00";
  return new Date(ms + KST_OFFSET_MS).toISOString().slice(11, 16);
}

export function cleanUntrusted(val) {
  return neutralizeUntrustedText(val).text;
}
