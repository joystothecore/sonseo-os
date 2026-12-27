// The owner approves or rejects a candidate, and settles a conflict with an earlier memory.
import {
  SHAREABLE_LIFE_CATEGORIES,
  CATEGORY_DEFAULT_SENSITIVITY,
  PROHIBITED_CATEGORIES
} from "../constants.js";
import { hasFormulaInjection, hasSecretContent, sha256Hex } from "../validation.js";
import { generateId } from "./records.js";

export function makeMemoryReview({ appendAudit, now, sheets }) {
  /**
   * M3-05 & M3-06: Approve or reject a pending candidate with explicit duplicate/conflict resolution.
   */
  async function reviewCandidate({
    candidateId,
    decision,
    conflictResolution = "auto",
    reason = "",
    editedValue = null,
    editedCategory = null
  }) {
    const cand = sheets.CANDIDATES.find((c) => c.candidate_id === candidateId);
    if (!cand) {
      return { ok: false, status: 404, code: "CANDIDATE_NOT_FOUND" };
    }
    if (cand.status !== "pending") {
      return { ok: false, status: 409, code: "CANDIDATE_ALREADY_REVIEWED", candidate: structuredClone(cand) };
    }

    const nowIso = new Date(now()).toISOString();

    if (decision === "reject") {
      cand.status = "rejected";
      cand.reviewed_at = nowIso;
      cand.review_reason = String(reason || "owner_rejected").slice(0, 200);
      for (const c of sheets.CONFLICTS) {
        if (c.candidate_id === candidateId && c.status === "open") {
          c.status = "resolved_rejected";
          c.resolved_at = nowIso;
        }
      }
      await appendAudit({ action: "REVIEW_CANDIDATE", decision: "DENY", code: "CANDIDATE_REJECTED", itemCount: 1 });
      return { ok: true, status: 200, code: "CANDIDATE_REJECTED", candidate: structuredClone(cand), memory: null };
    }

    if (decision !== "approve") {
      return { ok: false, status: 400, code: "INVALID_REVIEW_DECISION" };
    }

    const origCategory = String(cand.category || "").trim().toLowerCase();
    const origSens = String(cand.sensitivity_level || "").trim().toLowerCase();
    if (origSens === "prohibited" || PROHIBITED_CATEGORIES.has(origCategory)) {
      return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
    }

    let nextCategory = origCategory;
    let categoryChanged = false;
    if (editedCategory !== null && editedCategory !== undefined && String(editedCategory).trim() !== "") {
      const cat = String(editedCategory).trim().toLowerCase();
      if (PROHIBITED_CATEGORIES.has(cat)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(cat)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY" };
      }
      categoryChanged = cat !== origCategory;
      nextCategory = cat;
    }
    if (!SHAREABLE_LIFE_CATEGORIES.includes(nextCategory)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY" };
    }

    let nextValue = String(cand.value ?? "").trim();
    if (editedValue !== null && editedValue !== undefined) {
      const cleanEdit = String(editedValue).trim();
      if (!cleanEdit || cleanEdit.length > 4000) {
        return { ok: false, status: 400, code: "INVALID_VALUE" };
      }
      if (hasFormulaInjection(cleanEdit)) {
        return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
      }
      if (hasSecretContent(cleanEdit)) {
        return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
      }
      nextValue = cleanEdit;
    }
    if (!nextValue || hasFormulaInjection(nextValue) || hasFormulaInjection(cand.key)) {
      return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
    }
    if (hasSecretContent(nextValue) || hasSecretContent(cand.key)) {
      return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
    }

    const nextSensitivity = categoryChanged
      ? CATEGORY_DEFAULT_SENSITIVITY[nextCategory] || cand.sensitivity_level
      : cand.sensitivity_level || CATEGORY_DEFAULT_SENSITIVITY[nextCategory] || "personal";

    const existing = sheets.MEMORIES.find(
      (m) => m.key === cand.key && m.confirmation_status === "confirmed" && m.is_revoked !== true
    );

    // Exact duplicate check
    if (existing && existing.value === nextValue) {
      cand.category = nextCategory;
      cand.value = nextValue;
      cand.sensitivity_level = nextSensitivity;
      cand.status = "merged_duplicate";
      cand.reviewed_at = nowIso;
      existing.last_verified_at = nowIso;
      await appendAudit({ action: "REVIEW_CANDIDATE", decision: "ALLOW", code: "DUPLICATE_MERGED", itemCount: 1 });
      return {
        ok: true,
        status: 200,
        code: "DUPLICATE_MERGED",
        candidate: structuredClone(cand),
        memory: structuredClone(existing)
      };
    }

    // Value conflict check -> requires explicit owner decision (do NOT mutate cand before resolution succeeds!)
    if (existing && existing.value !== nextValue) {
      let conflict = sheets.CONFLICTS.find(
        (c) => c.memory_id === existing.memory_id && (c.candidate_id === cand.candidate_id || c.key === cand.key) && c.status === "open"
      );
      if (!conflict) {
        conflict = {
          conflict_id: generateId("conf"),
          memory_id: existing.memory_id,
          candidate_id: cand.candidate_id,
          key: cand.key,
          existing_value: existing.value,
          candidate_value: nextValue,
          status: "open",
          reason: "value_mismatch",
          created_at: nowIso
        };
        sheets.CONFLICTS.push(conflict);
      }

      if (conflictResolution === "auto") {
        return {
          ok: false,
          status: 409,
          code: "CONFLICT_RESOLUTION_REQUIRED",
          conflict: structuredClone(conflict),
          existing_memory: structuredClone(existing),
          candidate: structuredClone(cand)
        };
      }

      if (conflictResolution === "keep_existing") {
        cand.status = "rejected_by_conflict";
        cand.reviewed_at = nowIso;
        conflict.status = "resolved_keep_existing";
        conflict.resolved_at = nowIso;
        await appendAudit({ action: "RESOLVE_CONFLICT", decision: "ALLOW", code: "CONFLICT_KEPT_EXISTING", itemCount: 1 });
        return {
          ok: true,
          status: 200,
          code: "CONFLICT_KEPT_EXISTING",
          candidate: structuredClone(cand),
          memory: structuredClone(existing),
          conflict: structuredClone(conflict)
        };
      }

      if (conflictResolution === "replace_with_candidate") {
        cand.category = nextCategory;
        cand.value = nextValue;
        cand.sensitivity_level = nextSensitivity;
        const txId = generateId("tx");
        sheets.PRIVATE_VERSIONS.push({
          memory_id: existing.memory_id,
          version: existing.version,
          snapshot_json: JSON.stringify(existing),
          tx_id: txId,
          archived_at: nowIso
        });
        existing.category = nextCategory;
        existing.value = cand.value;
        existing.version = Number(existing.version || 1) + 1;
        existing.source = cand.source ? structuredClone(cand.source) : existing.source;
        existing.source_label = cand.source?.reference_label || existing.source_label;
        existing.recorded_at = cand.recorded_at ?? existing.recorded_at ?? null;
        existing.effective_at = cand.effective_at ?? existing.effective_at ?? null;
        existing.valid_until = cand.valid_until ?? existing.valid_until ?? null;
        existing.last_verified_at = nowIso;
        existing.sensitivity_level = cand.sensitivity_level || existing.sensitivity_level;

        cand.status = "approved";
        cand.reviewed_at = nowIso;
        conflict.status = "resolved_replace";
        conflict.resolved_at = nowIso;

        const valHash = await sha256Hex(`${existing.key}:${existing.value}`);
        sheets.HISTORY.push({
          tx_id: txId,
          target_sheet: "MEMORIES",
          target_id: existing.memory_id,
          operation: "CONFLICT_REPLACE_UPDATE",
          value_sha256: valHash,
          created_at: nowIso
        });
        await appendAudit({ action: "RESOLVE_CONFLICT", decision: "ALLOW", code: "CONFLICT_REPLACED", itemCount: 1 });
        return {
          ok: true,
          status: 200,
          code: "CONFLICT_REPLACED",
          candidate: structuredClone(cand),
          memory: structuredClone(existing),
          conflict: structuredClone(conflict)
        };
      }

      return { ok: false, status: 400, code: "INVALID_CONFLICT_RESOLUTION" };
    }

    // All validation & conflict checks passed -> commit edits before creating memory
    cand.category = nextCategory;
    cand.value = nextValue;
    cand.sensitivity_level = nextSensitivity;

    // New confirmed memory (preserving source, timestamps, version=1, sensitivity_level)
    const txId = generateId("tx");
    const memory = {
      memory_id: generateId("mem"),
      category: cand.category,
      sub_category: cand.sub_category || "",
      subject: cand.subject,
      attribute: cand.attribute,
      key: cand.key,
      value: cand.value,
      confirmation_status: "confirmed",
      sensitivity_level: cand.sensitivity_level,
      is_revoked: false,
      version: 1,
      entity_id: cand.entity_id || null,
      source: cand.source ? structuredClone(cand.source) : null,
      source_label: cand.source?.reference_label || "Owner Approved Candidate",
      recorded_at: cand.recorded_at ?? null,
      effective_at: cand.effective_at ?? null,
      valid_until: cand.valid_until ?? null,
      last_verified_at: cand.last_verified_at ?? nowIso,
      fact_type: cand.fact_type || "user_stated_fact",
      approved_from_candidate_id: cand.candidate_id,
      created_at: nowIso
    };
    sheets.MEMORIES.push(memory);
    cand.status = "approved";
    cand.reviewed_at = nowIso;

    const valHash = await sha256Hex(`${memory.key}:${memory.value}`);
    sheets.HISTORY.push({
      tx_id: txId,
      target_sheet: "MEMORIES",
      target_id: memory.memory_id,
      operation: "PROMOTE_CANDIDATE_CONFIRMED",
      value_sha256: valHash,
      created_at: nowIso
    });
    await appendAudit({ action: "REVIEW_CANDIDATE", decision: "ALLOW", code: "CANDIDATE_APPROVED", itemCount: 1 });
    return {
      ok: true,
      status: 200,
      code: "CANDIDATE_APPROVED",
      candidate: structuredClone(cand),
      memory: structuredClone(memory)
    };
  }

  return { reviewCandidate };
}
