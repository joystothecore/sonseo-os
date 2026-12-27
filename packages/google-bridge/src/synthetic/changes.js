// Correcting and revoking a memory, keeping its earlier version.
import {
  SHAREABLE_LIFE_CATEGORIES,
  CATEGORY_DEFAULT_SENSITIVITY,
  PROHIBITED_CATEGORIES,
  SENSITIVITY_RANK
} from "../constants.js";
import { hasFormulaInjection, hasSecretContent, sha256Hex } from "../validation.js";
import { generateId } from "./records.js";

export function makeMemoryChanges({ appendAudit, now, sheets }) {
  /**
   * M3-07: Approval-based memory correction with PRIVATE_VERSIONS snapshot & optimistic version lock.
   */
  async function correctMemory({
    memoryId,
    newValue,
    newCategory = null,
    expectedVersion = null,
    reason = "",
    approved = false,
    approvalId = null
  }) {
    if (approved !== true) {
      await appendAudit({ action: "CORRECT_MEMORY", decision: "DENY", code: "APPROVAL_REQUIRED" });
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED", memory: null };
    }
    const mem = sheets.MEMORIES.find((m) => m.memory_id === memoryId);
    if (!mem) return { ok: false, status: 404, code: "MEMORY_NOT_FOUND", memory: null };
    if (mem.is_revoked === true) return { ok: false, status: 409, code: "MEMORY_ALREADY_REVOKED", memory: null };

    if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== Number(mem.version)) {
      return { ok: false, status: 409, code: "VERSION_CONFLICT", memory: structuredClone(mem) };
    }

    const cleanVal = String(newValue ?? "").trim();
    if (!cleanVal || cleanVal.length > 4000) {
      return { ok: false, status: 400, code: "INVALID_VALUE", memory: null };
    }
    if (hasFormulaInjection(cleanVal)) {
      return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED", memory: null };
    }
    if (hasSecretContent(cleanVal)) {
      return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED", memory: null };
    }
    let nextCategory = null;
    if (newCategory !== null && newCategory !== undefined && String(newCategory).trim() !== "") {
      const cat = String(newCategory).trim().toLowerCase();
      if (PROHIBITED_CATEGORIES.has(cat)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED", memory: null };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(cat)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY", memory: null };
      }
      nextCategory = cat;
    }

    const nowIso = new Date(now()).toISOString();
    const txId = generateId("tx");
    sheets.PRIVATE_VERSIONS.push({
      memory_id: mem.memory_id,
      version: mem.version,
      snapshot_json: JSON.stringify(mem),
      tx_id: txId,
      archived_at: nowIso
    });

    if (nextCategory && nextCategory !== mem.category) {
      mem.category = nextCategory;
      const existingRank = SENSITIVITY_RANK[mem.sensitivity_level] ?? 1;
      const targetSens = CATEGORY_DEFAULT_SENSITIVITY[nextCategory] || mem.sensitivity_level;
      const targetRank = SENSITIVITY_RANK[targetSens] ?? 1;
      if (targetRank > existingRank) {
        mem.sensitivity_level = targetSens;
      }
    }
    mem.value = cleanVal;
    mem.version = Number(mem.version || 1) + 1;
    mem.last_verified_at = nowIso;
    mem.last_approval_id = approvalId || null;

    const valHash = await sha256Hex(`${mem.key}:${mem.value}`);
    sheets.HISTORY.push({
      tx_id: txId,
      target_sheet: "MEMORIES",
      target_id: mem.memory_id,
      operation: "APPROVED_CORRECTION",
      reason: String(reason || "owner_correction").slice(0, 200),
      value_sha256: valHash,
      created_at: nowIso
    });
    await appendAudit({ action: "CORRECT_MEMORY", decision: "ALLOW", code: "MEMORY_CORRECTED", itemCount: 1 });
    return { ok: true, status: 200, code: "MEMORY_CORRECTED", memory: structuredClone(mem) };
  }

  /**
   * M3-07: Approval-based memory revocation (immediately excluded from all future retrieval).
   */
  async function revokeMemory({ memoryId, reason = "", approved = false, approvalId = null }) {
    if (approved !== true) {
      await appendAudit({ action: "REVOKE_MEMORY", decision: "DENY", code: "APPROVAL_REQUIRED" });
      return { ok: false, status: 403, code: "APPROVAL_REQUIRED", memory: null };
    }
    const mem = sheets.MEMORIES.find((m) => m.memory_id === memoryId);
    if (!mem) return { ok: false, status: 404, code: "MEMORY_NOT_FOUND", memory: null };
    if (mem.is_revoked === true) {
      return { ok: true, status: 200, code: "MEMORY_ALREADY_REVOKED", memory: structuredClone(mem) };
    }

    const nowIso = new Date(now()).toISOString();
    const txId = generateId("tx");
    sheets.PRIVATE_VERSIONS.push({
      memory_id: mem.memory_id,
      version: mem.version,
      snapshot_json: JSON.stringify(mem),
      tx_id: txId,
      archived_at: nowIso
    });

    mem.is_revoked = true;
    mem.revoked_at = nowIso;
    mem.version = Number(mem.version || 1) + 1;
    mem.last_approval_id = approvalId || null;

    const valHash = await sha256Hex(`${mem.key}:REVOKED`);
    sheets.HISTORY.push({
      tx_id: txId,
      target_sheet: "MEMORIES",
      target_id: mem.memory_id,
      operation: "APPROVED_REVOCATION",
      reason: String(reason || "owner_revoked").slice(0, 200),
      value_sha256: valHash,
      created_at: nowIso
    });
    await appendAudit({ action: "REVOKE_MEMORY", decision: "ALLOW", code: "MEMORY_REVOKED", itemCount: 1 });
    return { ok: true, status: 200, code: "MEMORY_REVOKED", memory: structuredClone(mem) };
  }

  return { correctMemory, revokeMemory };
}
