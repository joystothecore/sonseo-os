// The lists of memories, candidates, conflicts, earlier versions and the log.
import { MEMORY_CORE_SHEETS, SHAREABLE_LIFE_CATEGORIES, RETRIEVAL_LIMITS } from "../constants.js";
import { neutralizeUntrustedText, hasFormulaInjection, hasSecretContent } from "../validation.js";

export function makeMemoryLists({ now, sheets }) {
  function listMemories({
    category = null,
    categories: allowedCategories = null,
    query = "",
    limit = 200,
    excludeOpenConflicts = false,
    excludeStale = false
  } = {}) {
    const catFilter = category && category !== "all" ? String(category).trim().toLowerCase() : null;
    if (catFilter && !SHAREABLE_LIFE_CATEGORIES.includes(catFilter)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY", categories: {}, total_count: 0, items: [] };
    }
    const allowedCatSet = Array.isArray(allowedCategories)
      ? new Set(allowedCategories.map((c) => String(c || "").trim().toLowerCase()).filter(Boolean))
      : null;
    const openConflictMemoryIds = excludeOpenConflicts
      ? new Set(
          sheets.CONFLICTS.filter((c) => c.status === "open")
            .flatMap((c) => [c.memory_id, c.key])
            .filter(Boolean)
        )
      : null;

    const qText = String(query ?? "").trim().toLowerCase();
    const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 200)), 500);
    const nowMs = now();
    const staleThresholdMs = RETRIEVAL_LIMITS.STALE_DAYS * 86400_000;
    const categories = Object.create(null);
    for (const c of SHAREABLE_LIFE_CATEGORIES) categories[c] = 0;

    const active = [];
    for (const m of sheets.MEMORIES) {
      if (m.confirmation_status !== "confirmed" || m.is_revoked === true) continue;
      if (!SHAREABLE_LIFE_CATEGORIES.includes(m.category)) continue;
      if (m.sensitivity_level === "prohibited") continue;
      if (hasFormulaInjection(m.value) || hasSecretContent(m.value) || hasFormulaInjection(m.key) || hasSecretContent(m.key)) {
        continue;
      }
      if (openConflictMemoryIds && (openConflictMemoryIds.has(m.memory_id) || openConflictMemoryIds.has(m.key))) {
        continue;
      }
      const verifiedMs = Date.parse(m.last_verified_at || "");
      const isStale = Number.isFinite(verifiedMs) && nowMs - verifiedMs > staleThresholdMs;
      if (excludeStale && isStale) continue;
      categories[m.category] = (categories[m.category] || 0) + 1;
      active.push({ ...m, stale: isStale });
    }

    const items = [];
    for (const m of active) {
      if (catFilter && m.category !== catFilter) continue;
      if (allowedCatSet && !allowedCatSet.has(m.category)) continue;
      if (qText) {
        const hay = `${m.category} ${m.subject} ${m.attribute} ${m.key} ${m.value} ${m.source_label || ""}`.toLowerCase();
        if (!hay.includes(qText)) continue;
      }
      items.push({
        memory_id: m.memory_id,
        category: m.category,
        key: neutralizeUntrustedText(m.key).text,
        value: neutralizeUntrustedText(m.value).text,
        sensitivity_level: m.sensitivity_level,
        version: m.version,
        stale: m.stale,
        last_verified_at: m.last_verified_at,
        source_label: neutralizeUntrustedText(m.source_label || "Memory Core").text
      });
    }
    return {
      ok: true,
      status: 200,
      code: "OK",
      categories,
      total_count: active.length,
      count: Math.min(items.length, safeLimit),
      items: items.slice(0, safeLimit)
    };
  }

  function listCandidates({ status = "pending" } = {}) {
    return sheets.CANDIDATES.filter((c) => !status || c.status === status).map((c) => structuredClone(c));
  }

  function listConflicts({ status = "open" } = {}) {
    return sheets.CONFLICTS.filter((c) => !status || c.status === status).map((c) => structuredClone(c));
  }

  function getMemoryById(memoryId) {
    const found = sheets.MEMORIES.find((m) => m.memory_id === memoryId);
    return found ? structuredClone(found) : null;
  }

  function getVersions(memoryId) {
    return sheets.PRIVATE_VERSIONS.filter((v) => v.memory_id === memoryId).map((v) => structuredClone(v));
  }

  function getSchemaSummary() {
    return {
      sheetCount: MEMORY_CORE_SHEETS.length,
      sheets: MEMORY_CORE_SHEETS.map((name) => ({
        name,
        rowCount: sheets[name].length
      })),
      settings: Object.fromEntries(sheets.SETTINGS.map((row) => [row.key, row.value]))
    };
  }

  function getAuditLogs() {
    return sheets.AUDIT_LOG.map((entry) => ({ ...entry }));
  }

  return {
    listMemories,
    listCandidates,
    listConflicts,
    getMemoryById,
    getVersions,
    getSchemaSummary,
    getAuditLogs
  };
}
