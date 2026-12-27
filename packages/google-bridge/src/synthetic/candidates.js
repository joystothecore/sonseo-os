// New memories wait here as candidates, one at a time or from an import.
import { validateCandidateInput, isValidIdempotencyKey, sha256Hex } from "../validation.js";
import { generateId } from "./records.js";

export function makeMemoryCandidates({ appendAudit, now, sheets }) {
  async function createCandidate(input, { idempotencyKey = null, expectedBaseVersion = 0 } = {}) {
    const validation = validateCandidateInput(input);
    if (!validation.ok) {
      await appendAudit({
        action: "CREATE_CANDIDATE",
        decision: "DENY",
        code: validation.code
      });
      return { ok: false, code: validation.code, message: validation.message, candidate: null };
    }

    const norm = validation.normalized;
    if (idempotencyKey !== null && idempotencyKey !== undefined && String(idempotencyKey).trim() !== "") {
      if (!isValidIdempotencyKey(idempotencyKey)) {
        await appendAudit({
          action: "CREATE_CANDIDATE",
          decision: "DENY",
          code: "INVALID_IDEMPOTENCY_KEY"
        });
        return {
          ok: false,
          code: "INVALID_IDEMPOTENCY_KEY",
          message: "Idempotency key must be 1..128 safe characters without formulas or secrets.",
          candidate: null
        };
      }
    }
    const idemKey =
      idempotencyKey && String(idempotencyKey).trim()
        ? String(idempotencyKey).trim()
        : `auto_${(await sha256Hex(`${norm.category}|${norm.key}|${norm.value}`)).slice(0, 16)}`;

    const existing = sheets.CANDIDATES.find((c) => c.idempotency_key === idemKey);
    if (existing) {
      await appendAudit({
        action: "CREATE_CANDIDATE",
        decision: "ALLOW",
        code: "IDEMPOTENT_REPLAY"
      });
      return {
        ok: true,
        deduplicated: true,
        code: "IDEMPOTENT_REPLAY",
        candidate: structuredClone(existing)
      };
    }

    const contentHash = await sha256Hex(`${norm.key}:${norm.value}`);
    const nowIso = new Date(now()).toISOString();
    const candidate = {
      candidate_id: generateId("cand"),
      idempotency_key: idemKey,
      category: norm.category,
      sub_category: norm.sub_category,
      subject: norm.subject,
      attribute: norm.attribute,
      key: norm.key,
      value: norm.value,
      status: "pending",
      confirmation_status: norm.confirmation_status,
      sensitivity_level: norm.sensitivity_level,
      fact_type: norm.fact_type,
      source: norm.source,
      recorded_at: norm.recorded_at,
      effective_at: norm.effective_at,
      valid_until: norm.valid_until,
      last_verified_at: norm.last_verified_at,
      entity_id: norm.entity_id,
      notes: norm.notes,
      expected_base_version: Number.isSafeInteger(expectedBaseVersion) ? expectedBaseVersion : 0,
      content_hash: contentHash.slice(0, 24),
      created_at: nowIso
    };

    sheets.CANDIDATES.push(candidate);
    sheets.SOURCES.push({
      source_id: generateId("src"),
      candidate_id: candidate.candidate_id,
      provider: norm.source.provider,
      surface: norm.source.surface,
      reference_label: norm.source.reference_label,
      content_hash: contentHash.slice(0, 24),
      created_at: nowIso
    });
    sheets.HISTORY.push({
      tx_id: generateId("tx"),
      target_sheet: "CANDIDATES",
      target_id: candidate.candidate_id,
      operation: "INSERT_PENDING_CANDIDATE",
      value_sha256: contentHash,
      created_at: nowIso
    });

    await appendAudit({
      action: "CREATE_CANDIDATE",
      decision: "ALLOW",
      code: "CANDIDATE_CREATED",
      itemCount: 1
    });

    return {
      ok: true,
      deduplicated: false,
      code: "CANDIDATE_CREATED",
      candidate: structuredClone(candidate)
    };
  }

  /**
   * M3-04 & M3-05: Selective V10.4.2-B Import from ChatGPT/Gemini exports or user docs.
   * All selected items enter CANDIDATES(pending) ONLY; never auto-confirms.
   */
  async function importSelectedBatch(batch, { selectedItemIds = null } = {}) {
    if (!batch || typeof batch !== "object" || Array.isArray(batch)) {
      return { ok: false, code: "INVALID_IMPORT_BATCH" };
    }
    if (batch.schema_version !== "10.4.2-B") {
      return { ok: false, code: "UNSUPPORTED_SCHEMA_VERSION" };
    }
    const jobId = String(batch.import_job_id ?? "").trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,79}$/.test(jobId)) {
      return { ok: false, code: "INVALID_IMPORT_JOB_ID" };
    }
    if (!Array.isArray(batch.items) || batch.items.length < 1 || batch.items.length > 200) {
      return { ok: false, code: "INVALID_IMPORT_ITEMS_COUNT" };
    }

    const selectionSet =
      Array.isArray(selectedItemIds) && selectedItemIds.length > 0
        ? new Set(selectedItemIds.map(String))
        : null;

    const imported = [];
    const blocked = [];
    const skippedIds = [];
    let deduplicatedCount = 0;
    let conflictFlaggedCount = 0;

    for (const item of batch.items) {
      const itemId = String(item?.import_item_id ?? "").trim();
      if (!itemId) {
        blocked.push({ import_item_id: null, code: "MISSING_IMPORT_ITEM_ID" });
        continue;
      }
      if (selectionSet && !selectionSet.has(itemId)) {
        skippedIds.push(itemId);
        continue;
      }

      const res = await createCandidate(item, { idempotencyKey: `${jobId}:${itemId}` });
      if (!res.ok) {
        blocked.push({ import_item_id: itemId, code: res.code, message: res.message });
        continue;
      }
      if (res.deduplicated) {
        deduplicatedCount += 1;
      }

      // Check against existing active confirmed memories for duplicate or value conflict (M3-06)
      const cand = res.candidate;
      const existing = sheets.MEMORIES.find(
        (m) => m.key === cand.key && m.confirmation_status === "confirmed" && m.is_revoked !== true
      );
      let relation = "new";
      if (existing) {
        if (existing.value === cand.value) {
          relation = "duplicate";
        } else {
          relation = "conflict";
          const alreadyOpen = sheets.CONFLICTS.some(
            (c) => c.candidate_id === cand.candidate_id && c.status === "open"
          );
          if (!alreadyOpen) {
            const isOutdated =
              cand.recorded_at &&
              existing.last_verified_at &&
              Date.parse(cand.recorded_at) < Date.parse(existing.last_verified_at);
            sheets.CONFLICTS.push({
              conflict_id: generateId("conf"),
              memory_id: existing.memory_id,
              candidate_id: cand.candidate_id,
              key: cand.key,
              existing_value: existing.value,
              candidate_value: cand.value,
              status: "open",
              reason: isOutdated ? "outdated_import_value" : "value_mismatch",
              created_at: new Date(now()).toISOString()
            });
            conflictFlaggedCount += 1;
          }
        }
      }

      imported.push({
        import_item_id: itemId,
        candidate_id: cand.candidate_id,
        key: cand.key,
        status: cand.status,
        relation,
        deduplicated: res.deduplicated
      });
    }

    await appendAudit({
      action: "IMPORT_BATCH",
      decision: "ALLOW",
      code: "IMPORT_STAGED_PENDING",
      itemCount: imported.length
    });

    return {
      ok: true,
      code: "IMPORT_STAGED_PENDING",
      import_job_id: jobId,
      total_in_batch: batch.items.length,
      selected_count: batch.items.length - skippedIds.length,
      imported_count: imported.length,
      deduplicated_count: deduplicatedCount,
      blocked_count: blocked.length,
      conflict_flagged_count: conflictFlaggedCount,
      imported,
      blocked,
      skipped_ids: skippedIds
    };
  }

  return { createCandidate, importSelectedBatch };
}
