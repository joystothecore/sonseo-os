// New memories wait here as candidates until the owner approves or rejects them.
import {
  ALLOWED_RETRIEVAL_TIERS, CATEGORY_DEFAULT_SENSITIVITY, PROHIBITED_CATEGORIES, SHAREABLE_LIFE_CATEGORIES
} from "../constants.js";
import {
  hasFormulaInjection, hasSecretContent, isValidIdempotencyKey, validateCandidateInput
} from "../validation.js";
import { resolveCandidateStatus, validateSafeMetadata } from "./memory-rows.js";
import { generateId } from "./shared.js";
import { buildRowFromHeaders } from "./sheets.js";

export function makeMemoryCandidates({ appendTabRow, invalidateCache, now, readTabTable, updateTabRow }) {
  const idemMap = new Map();

  async function createCandidate(input = {}) {
    const validation = validateCandidateInput(input);
    if (!validation.ok) {
      return { ok: false, status: validation.status, code: validation.code, candidate: null };
    }
    const { normalized } = validation;
    const idemKey = String(input.idempotencyKey || "").trim();
    if (idemKey) {
      if (!isValidIdempotencyKey(idemKey)) {
        return { ok: false, status: 400, code: "INVALID_IDEMPOTENCY_KEY", candidate: null };
      }
      if (idemMap.has(idemKey)) {
        return { ok: true, status: 200, code: "IDEMPOTENT_REPLAY", deduplicated: true, candidate: idemMap.get(idemKey) };
      }
    }

    const nowIso = new Date(now()).toISOString();
    const candidateId = generateId("cand");
    const candidate = {
      candidate_id: candidateId,
      category: normalized.category,
      subject: normalized.subject,
      attribute: normalized.attribute,
      key: `${normalized.subject}.${normalized.attribute}`,
      value: normalized.value,
      sensitivity_level: normalized.sensitivity_level,
      status: "pending",
      source_label: normalized.source_label || "SONSEO OS Live Capture",
      created_at: nowIso
    };

    const candTable = await readTabTable("CANDIDATES", { optional: true });
    const fallbackRow = [
      candidate.candidate_id,
      candidate.category,
      candidate.subject,
      candidate.attribute,
      candidate.key,
      candidate.value,
      candidate.sensitivity_level,
      candidate.status,
      candidate.source_label,
      candidate.created_at
    ];
    const rowValues = buildRowFromHeaders(
      candTable.headers,
      null,
      {
        candidate_id: candidate.candidate_id,
        idempotency_key: idemKey || candidate.candidate_id,
        target_memory_id: "",
        expected_base_version: "",
        action_type: "create",
        category: candidate.category,
        sub_category: candidate.attribute,
        subject: candidate.subject,
        attribute: candidate.attribute,
        key: candidate.key,
        proposed_value: candidate.value,
        value: candidate.value,
        entity_id: "",
        source_id: candidate.source_label,
        source_label: candidate.source_label,
        recorded_at: nowIso,
        valid_from: "",
        valid_until: "",
        sensitivity_level: candidate.sensitivity_level,
        proposed_policy_id: "",
        review_status: "pending",
        status: "pending",
        conflict_id: "",
        created_at: nowIso,
        reviewed_at: "",
        reviewer_note: ""
      },
      fallbackRow
    );
    await appendTabRow("CANDIDATES", rowValues);

    if (idemKey) idemMap.set(idemKey, candidate);
    return { ok: true, status: 201, code: "CANDIDATE_CREATED", deduplicated: false, candidate };
  }

  async function importSelectedBatch({ items = [], sourceApp = "manual_import", batchLabel = "" } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { ok: false, status: 400, code: "EMPTY_IMPORT_BATCH", imported: [], rejected: [] };
    }
    const imported = [];
    const rejected = [];
    for (const item of items.slice(0, 20)) {
      const res = await createCandidate({
        ...item,
        source_label: `${sourceApp}${batchLabel ? `:${batchLabel}` : ""}`
      });
      if (res.ok) {
        imported.push(res.candidate);
      } else {
        rejected.push({ code: res.code, item_key: item?.attribute || "unknown" });
      }
    }
    return { ok: true, status: 200, code: "IMPORT_BATCH_PROCESSED", imported, rejected };
  }

  async function reviewCandidate({
    candidateId,
    decision,
    approvalId = null,
    reason = "",
    editedValue = null,
    editedCategory = null
  } = {}) {
    if (!candidateId || !decision) {
      return { ok: false, status: 400, code: "INVALID_REVIEW_PARAMS" };
    }
    const act = String(decision).trim().toLowerCase();
    if (act !== "approve" && act !== "reject") {
      return { ok: false, status: 400, code: "INVALID_REVIEW_DECISION" };
    }
    const safeReason = validateSafeMetadata(reason);
    const safeApprovalId = validateSafeMetadata(approvalId || "");
    if (safeReason === null || safeApprovalId === null) {
      return { ok: false, status: 400, code: "INVALID_AUDIT_METADATA" };
    }

    const candTable = await readTabTable("CANDIDATES", { optional: true });
    const candRow = candTable.rows.find(
      (r) => String(r.candidate_id || r.id || "") === candidateId && resolveCandidateStatus(r) === "pending"
    );
    if (!candRow) {
      return { ok: false, status: 404, code: "CANDIDATE_NOT_FOUND" };
    }

    const attr = String(
      candRow.attribute || candRow.sub_category || (candRow.key ? String(candRow.key).split(".").slice(1).join(".") : "note")
    ).trim();
    const origCategory = String(candRow.category || "project_dev").trim().toLowerCase();
    const origSens = String(candRow.sensitivity_level || "").trim().toLowerCase();
    let finalCategory = origCategory;
    let finalValue = String(candRow.proposed_value ?? candRow.value ?? "").trim();
    let categoryChanged = false;

    const candKey = String(candRow.key || `${candRow.subject || "self"}.${attr}`).trim();
    const candSourceLabel = String(candRow.source_label || candRow.source_id || "Approved Candidate").trim();

    if (act === "approve") {
      if (origSens === "prohibited" || PROHIBITED_CATEGORIES.has(origCategory)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (editedCategory !== null && editedCategory !== undefined && String(editedCategory).trim() !== "") {
        const nextCat = String(editedCategory).trim().toLowerCase();
        if (PROHIBITED_CATEGORIES.has(nextCat)) {
          return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
        }
        if (!SHAREABLE_LIFE_CATEGORIES.includes(nextCat)) {
          return { ok: false, status: 400, code: "INVALID_CATEGORY" };
        }
        categoryChanged = nextCat !== origCategory;
        finalCategory = nextCat;
      }
      if (PROHIBITED_CATEGORIES.has(finalCategory)) {
        return { ok: false, status: 400, code: "CREDENTIALS_HARD_BLOCKED" };
      }
      if (!SHAREABLE_LIFE_CATEGORIES.includes(finalCategory)) {
        return { ok: false, status: 400, code: "INVALID_CATEGORY" };
      }
      if (editedValue !== null && editedValue !== undefined) {
        const cleanEdit = String(editedValue).trim();
        if (!cleanEdit || cleanEdit.length > 4000) {
          return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
        }
        if (hasFormulaInjection(cleanEdit)) {
          return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
        }
        if (hasSecretContent(cleanEdit)) {
          return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
        }
        finalValue = cleanEdit;
      }
      if (!finalValue || finalValue.length > 4000) {
        return { ok: false, status: 400, code: "INVALID_MEMORY_VALUE" };
      }
      if (hasFormulaInjection(finalValue) || hasFormulaInjection(candKey) || hasFormulaInjection(candSourceLabel)) {
        return { ok: false, status: 400, code: "FORMULA_INJECTION_BLOCKED" };
      }
      if (hasSecretContent(finalValue) || hasSecretContent(candKey) || hasSecretContent(candSourceLabel)) {
        return { ok: false, status: 400, code: "SECRET_CONTENT_BLOCKED" };
      }
    }

    const defaultSensForCat = CATEGORY_DEFAULT_SENSITIVITY[finalCategory] || "personal";
    const resolvedSens = categoryChanged
      ? defaultSensForCat
      : ALLOWED_RETRIEVAL_TIERS.has(origSens)
        ? origSens
        : defaultSensForCat;

    const cand = {
      candidate_id: String(candRow.candidate_id || candRow.id || ""),
      category: finalCategory,
      subject: String(candRow.subject || "self").trim(),
      attribute: attr,
      key: candKey,
      value: finalValue,
      sensitivity_level: resolvedSens,
      source_label: candSourceLabel,
      created_at: String(candRow.created_at || candRow.recorded_at || "")
    };
    const nowIso = new Date(now()).toISOString();
    const nextStatus = act === "approve" ? "approved" : "rejected";

    // H-1: Update CANDIDATES row status (header-aware so 21-col v4 sheets keep all columns intact)
    const updatedCandRow = buildRowFromHeaders(
      candTable.headers,
      candRow,
      {
        category: cand.category,
        proposed_value: cand.value,
        value: cand.value,
        sensitivity_level: cand.sensitivity_level,
        review_status: nextStatus,
        status: nextStatus,
        reviewed_at: nowIso,
        reviewer_note: safeReason || nextStatus
      },
      [
        cand.candidate_id,
        cand.category,
        cand.subject,
        cand.attribute,
        cand.key,
        cand.value,
        cand.sensitivity_level,
        nextStatus,
        cand.source_label,
        cand.created_at
      ]
    );
    await updateTabRow("CANDIDATES", candRow.__rowNumber, updatedCandRow);

    if (act === "approve") {
      const memoryId = generateId("mem");
      const memTable = await readTabTable("MEMORIES", { optional: true });
      const newMemRow = buildRowFromHeaders(
        memTable.headers,
        null,
        {
          memory_id: memoryId,
          category: cand.category,
          sub_category: cand.attribute,
          subject: cand.subject,
          attribute: cand.attribute,
          key: cand.key,
          value: cand.value,
          entity_id: String(candRow.entity_id || ""),
          source_id: cand.source_label,
          source_label: cand.source_label,
          recorded_at: nowIso,
          valid_from: String(candRow.valid_from || ""),
          valid_until: String(candRow.valid_until || ""),
          confirmation_status: "confirmed",
          version: "1",
          storage_allowed: "TRUE",
          sensitivity_level: cand.sensitivity_level,
          access_policy_id: String(candRow.proposed_policy_id || ""),
          is_revoked: "FALSE",
          last_verified_at: nowIso,
          updated_at: nowIso,
          updated_by: "owner_web",
          notes: safeReason || "approved_candidate"
        },
        [
          memoryId,
          cand.category,
          cand.subject,
          cand.attribute,
          cand.key,
          cand.value,
          "confirmed",
          cand.sensitivity_level,
          "FALSE",
          "1",
          "",
          nowIso,
          cand.source_label
        ]
      );
      await appendTabRow("MEMORIES", newMemRow);
      await appendTabRow("AUDIT_LOG", [nowIso, "CANDIDATE_APPROVED", candidateId, memoryId, safeApprovalId, safeReason]);
      invalidateCache("MEMORIES");
      return { ok: true, status: 200, code: "CANDIDATE_APPROVED", memory_id: memoryId, candidate_id: candidateId };
    }

    await appendTabRow("AUDIT_LOG", [nowIso, "CANDIDATE_REJECTED", candidateId, "", safeApprovalId, safeReason]);
    return { ok: true, status: 200, code: "CANDIDATE_REJECTED", candidate_id: candidateId };
  }

  return { createCandidate, importSelectedBatch, reviewCandidate };
}
