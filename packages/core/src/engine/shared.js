// What more than one part of the engine uses: limits, dates, ids and the names of the memory categories.
const KST_OFFSET_MS = 9 * 3600 * 1000;
export const APPROVAL_TTL_MS = 10 * 60 * 1000; // 10-minute one-time approval TTL
export const STALE_DISPATCHING_MS = 10 * 60 * 1000; // Reconcile crashed dispatching rows to uncertain (never auto-retry)

const CATEGORY_LABELS_KO = Object.freeze({
  project_dev: "프로젝트 · 개발",
  profile_preference: "성향 · 취향",
  work_study_goal: "업무 · 학습 · 목표",
  health_medication: "건강 · 정신건강 · 복용약",
  family_relationship: "가족 · 인간관계",
  finance: "재정 (일반)"
});

export function formatMemoriesByCategory(items) {
  if (!Array.isArray(items) || items.length === 0) return "";
  const grouped = new Map();
  for (const item of items) {
    const cat = String(item?.category || "profile_preference");
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push(item);
  }
  const blocks = [];
  for (const [cat, list] of grouped.entries()) {
    const label = CATEGORY_LABELS_KO[cat] || cat;
    blocks.push(`[${label}]`);
    for (const m of list) {
      blocks.push(`- ${m.value}`);
    }
  }
  return blocks.join("\n");
}

export function toKstDate(nowMs) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}
