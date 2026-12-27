// Turning spreadsheet rows into memories, leaving out what must never be read.
import {
  ALLOWED_RETRIEVAL_TIERS, CATEGORY_DEFAULT_SENSITIVITY, PROHIBITED_CATEGORIES, SENSITIVITY_RANK
} from "../constants.js";
import { hasFormulaInjection, hasSecretContent } from "../validation.js";

export function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function parseBool(val) {
  if (typeof val === "boolean") return val;
  const s = String(val ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

export function validateSafeMetadata(value) {
  const s = String(value ?? "").trim().slice(0, 200);
  if (hasFormulaInjection(s) || hasSecretContent(s)) {
    return null;
  }
  return s;
}

export function resolveCandidateStatus(r) {
  const raw = String(r.review_status || r.status || "").trim().toLowerCase();
  if (raw) return raw;
  if (String(r.reviewed_at || "").trim()) return "reviewed";
  return "pending";
}

export function makeMemoryRows({ readTabTable }) {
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

  return { loadNormalizedMemories };
}
