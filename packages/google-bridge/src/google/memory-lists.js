// The lists of memories, candidates and conflicts.
import { PROHIBITED_CATEGORIES, RETRIEVAL_LIMITS, SHAREABLE_LIFE_CATEGORIES } from "../constants.js";
import { hasFormulaInjection, hasSecretContent } from "../validation.js";
import { resolveCandidateStatus, tokenize } from "./memory-rows.js";
import { cleanUntrusted } from "./shared.js";

export function makeMemoryLists({ loadNormalizedMemories, now, readTabRows }) {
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

  return { listMemories, listCandidates, listConflicts };
}
