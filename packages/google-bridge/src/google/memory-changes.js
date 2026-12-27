// Correcting and revoking a memory, keeping its earlier version.
import {
  CATEGORY_DEFAULT_SENSITIVITY, PROHIBITED_CATEGORIES, SENSITIVITY_RANK, SHAREABLE_LIFE_CATEGORIES
} from "../constants.js";
import { hasFormulaInjection, hasSecretContent } from "../validation.js";
import { validateSafeMetadata } from "./memory-rows.js";
import { generateId } from "./shared.js";
import { buildRowFromHeaders } from "./sheets.js";

export function makeMemoryChanges({
  appendTabRow, invalidateCache, loadNormalizedMemories, now, updateTabRow
}) {
  async function correctMemory({
    memoryId,
    newValue,
    newCategory = null,
    expectedVersion = null,
    reason = "",
    approved = false,
    approvalId = null
  } = {}) {
    if (!approved) {
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED" };
    }
    const cleanVal = String(newValue ?? "").trim();
    if (!cleanVal || cleanVal.length > 4000) {
      return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
    }
    if (hasFormulaInjection(cleanVal)) {
      return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
    }
    if (hasSecretContent(cleanVal)) {
      return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
    }
    let nextCategory = null;
    if (newCategory !== null && newCategory !== undefined && String(newCategory).trim() !== "") {
      const cat = String(newCategory).trim().toLowerCase();
      if (PROHIBITED_CATEGORIES.has(cat)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(cat)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY" };
      }
      nextCategory = cat;
    }
    const safeReason = validateSafeMetadata(reason || "owner_correction");
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const memories = await loadNormalizedMemories();
    const existing = memories.find((m) => m.memory_id === memoryId);
    if (!existing) {
      return { ok: false, status: 404, code: "MEMORY_NOT_FOUND" };
    }
    if (existing.is_revoked) {
      return { ok: false, status: 409, code: "MEMORY_ALREADY_REVOKED" };
    }
    if (existing.confirmation_status !== "confirmed") {
      return { ok: false, status: 409, code: "MEMORY_NOT_CONFIRMED" };
    }
    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== existing.version) {
      return { ok: false, status: 409, code: "VERSION_CONFLICT", current_version: existing.version };
    }

    const nowIso = new Date(now()).toISOString();
    const nextVersion = existing.version + 1;
    const categoryChanged = Boolean(nextCategory && nextCategory !== existing.category);
    const finalCategory = nextCategory || existing.category;
    const existingSensRank = SENSITIVITY_RANK[existing.sensitivity_level] ?? 1;
    const targetCatSens = CATEGORY_DEFAULT_SENSITIVITY[finalCategory] || existing.sensitivity_level;
    const targetCatRank = SENSITIVITY_RANK[targetCatSens] ?? 1;
    const finalSens = categoryChanged
      ? targetCatRank > existingSensRank
        ? targetCatSens
        : existing.sensitivity_level
      : existing.sensitivity_level;

    await appendTabRow("PRIVATE_VERSIONS", [
      generateId("ver"),
      existing.memory_id,
      String(existing.version),
      existing.value,
      nowIso,
      safeReason,
      safeApprovalId
    ]);
    // H-1: Update target row in MEMORIES (header-aware so 19-col v4 sheets keep all columns intact)
    const correctedRow = buildRowFromHeaders(
      existing.__headers,
      existing.__rawRow,
      {
        category: finalCategory,
        value: cleanVal,
        sensitivity_level: finalSens,
        version: String(nextVersion),
        last_verified_at: nowIso,
        updated_at: nowIso,
        updated_by: "owner_web",
        notes: safeReason || existing.__rawRow?.notes || ""
      },
      [
        existing.memory_id,
        finalCategory,
        existing.subject,
        existing.attribute,
        existing.key,
        cleanVal,
        existing.confirmation_status,
        finalSens,
        existing.is_revoked ? "TRUE" : "FALSE",
        String(nextVersion),
        existing.entity_id || "",
        nowIso,
        existing.source_label
      ]
    );
    await updateTabRow(existing.__tabName || "MEMORIES", existing.__rowNumber, correctedRow);
    await appendTabRow("AUDIT_LOG", [nowIso, "MEMORY_CORRECTED", existing.memory_id, String(nextVersion), safeApprovalId, safeReason]);
    invalidateCache(existing.__tabName || "MEMORIES");
    return {
      ok: true,
      status: 200,
      code: "MEMORY_CORRECTED",
      memory: { ...existing, category: finalCategory, sensitivity_level: finalSens, value: cleanVal, version: nextVersion, last_verified_at: nowIso }
    };
  }

  async function revokeMemory({ memoryId, reason = "", approved = false, approvalId = null } = {}) {
    if (!approved) {
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED" };
    }
    const safeReason = validateSafeMetadata(reason || "owner_revoke");
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const memories = await loadNormalizedMemories();
    const existing = memories.find((m) => m.memory_id === memoryId);
    if (!existing) {
      return { ok: false, status: 404, code: "MEMORY_NOT_FOUND" };
    }
    const nowIso = new Date(now()).toISOString();
    await appendTabRow("PRIVATE_VERSIONS", [
      generateId("ver"),
      existing.memory_id,
      String(existing.version),
      existing.value,
      nowIso,
      `REVOKED:${safeReason}`,
      safeApprovalId
    ]);
    // H-1: Update target row in MEMORIES with is_revoked=TRUE (header-aware for 19-col v4 sheets)
    const revokedRow = buildRowFromHeaders(
      existing.__headers,
      existing.__rawRow,
      {
        is_revoked: "TRUE",
        confirmation_status: "revoked",
        last_verified_at: nowIso,
        updated_at: nowIso,
        updated_by: "owner_web",
        notes: safeReason || existing.__rawRow?.notes || ""
      },
      [
        existing.memory_id,
        existing.category,
        existing.subject,
        existing.attribute,
        existing.key,
        existing.value,
        existing.confirmation_status,
        existing.sensitivity_level,
        "TRUE",
        String(existing.version),
        existing.entity_id || "",
        nowIso,
        existing.source_label
      ]
    );
    await updateTabRow(existing.__tabName || "MEMORIES", existing.__rowNumber, revokedRow);
    await appendTabRow("AUDIT_LOG", [nowIso, "MEMORY_REVOKED", existing.memory_id, "", safeApprovalId, safeReason]);
    invalidateCache(existing.__tabName || "MEMORIES");
    return { ok: true, status: 200, code: "MEMORY_REVOKED", memory: { ...existing, is_revoked: true } };
  }

  return { correctMemory, revokeMemory };
}
