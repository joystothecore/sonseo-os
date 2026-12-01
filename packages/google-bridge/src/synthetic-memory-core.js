/**
 * SONSEO OS — Synthetic Memory Core Store (12-Sheet SONSEO_MEMORY_DB v4 Contract)
 *
 * Used during M1-M3 so all memory retrieval, candidate registration, conflict separation,
 * and audit logging run against 100% synthetic/dummy fixtures without touching live personal data.
 */

import {
  MEMORY_CORE_SHEETS,
  MEMORY_CATEGORIES,
  SHAREABLE_LIFE_CATEGORIES,
  CATEGORY_DEFAULT_SENSITIVITY,
  PROHIBITED_CATEGORIES,
  SENSITIVITY_RANK,
  ALLOWED_RETRIEVAL_TIERS,
  ALLOWED_TARGET_SURFACES,
  RETRIEVAL_LIMITS,
  DEFAULT_SETTINGS
} from "./constants.js";
import {
  validateCandidateInput,
  isValidIdempotencyKey,
  neutralizeUntrustedText,
  hasFormulaInjection,
  hasSecretContent,
  queryHash12,
  sha256Hex
} from "./validation.js";

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function buildDefaultPermissions() {
  return MEMORY_CATEGORIES.map((category) => ({
    category,
    default_sensitivity: CATEGORY_DEFAULT_SENSITIVITY[category],
    storage_allowed: !PROHIBITED_CATEGORIES.has(category),
    external_ai_send_allowed: false,
    free_gemini_send_allowed: false
  }));
}

function buildDefaultSyncStatus() {
  return [
    { path_id: "chatgpt_web", status: "manual_context_pack_only", enabled: false },
    { path_id: "chatgpt_bridge_siwc", status: "synthetic_only", enabled: false },
    { path_id: "gemini_free_api", status: "permanently_blocked_pii", enabled: false },
    { path_id: "gemini_app", status: "manual_context_pack_only", enabled: false },
    { path_id: "SYNC_GEMINI_PAID_API", status: "disabled_unpaid", enabled: false }
  ];
}

function createSyntheticFixtures(nowMs) {
  const recentIso = new Date(nowMs - 5 * 86400 * 1000).toISOString();
  const staleIso = new Date(nowMs - 400 * 86400 * 1000).toISOString();

  return {
    ENTITIES: [
      {
        entity_id: "ent_syn_os",
        canonical_name: "SONSEO OS",
        entity_type: "project",
        aliases: ["손서오에스", "sonseo", "os", "비서"]
      },
      {
        entity_id: "ent_syn_self",
        canonical_name: "SYNTHETIC_DEMO_USER",
        entity_type: "person",
        aliases: ["나", "사용자", "본인", "demo_user"]
      }
    ],
    MEMORIES: [
      {
        memory_id: "mem_syn_001",
        category: "project_dev",
        subject: "project_sonseo_os",
        attribute: "architecture_stack",
        key: "project_sonseo_os.architecture_stack",
        value: "[합성] Cloudflare Pages PWA + Worker + D1 + Telegram 실시간 동기화, AI 독립 결정적 코어",
        confirmation_status: "confirmed",
        sensitivity_level: "non_sensitive",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_os",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #1"
      },
      {
        memory_id: "mem_syn_002",
        category: "work_study_goal",
        subject: "self",
        attribute: "stage1_primary_goal",
        key: "self.stage1_primary_goal",
        value: "[합성] Stage 1 MVP에서 아침 브리핑, 빠른 입력, 중단 업무 재시작을 AI 없이도 안정적으로 작동시키기",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #2"
      },
      {
        memory_id: "mem_syn_003",
        category: "profile_preference",
        subject: "self",
        attribute: "morning_drink",
        key: "self.morning_drink",
        value: "[합성] 아침 집중 시간에는 디카페인 보리차 또는 따뜻한 물을 선호함",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #3"
      },
      {
        memory_id: "mem_syn_004_stale",
        category: "profile_preference",
        subject: "self",
        attribute: "old_commute_note",
        key: "self.old_commute_note",
        value: "[합성-오래된기억] 1년 전 기록된 합성 통근 메모 (재확인 필요 대상)",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: staleIso,
        source_label: "Synthetic Fixture #4 (Stale)"
      },
      {
        memory_id: "mem_syn_005_conflict",
        category: "work_study_goal",
        subject: "self",
        attribute: "weekly_exercise_target",
        key: "self.weekly_exercise_target",
        value: "[합성-충돌기억] 주 3회 가벼운 산책 목표 (열린 충돌 존재)",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 2,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #5 (Conflicted)"
      },
      {
        memory_id: "mem_syn_006_revoked",
        category: "profile_preference",
        subject: "self",
        attribute: "revoked_habit",
        key: "self.revoked_habit",
        value: "[합성-철회됨] 철회된 항목이므로 절대 검색 결과에 노출되면 안 됨",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: true,
        version: 2,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #6 (Revoked)"
      },
      {
        memory_id: "mem_syn_007_sensitive",
        category: "health_medication",
        subject: "self",
        attribute: "synthetic_checkup_note",
        key: "self.synthetic_checkup_note",
        value: "[합성-민감등급] 정기 건강검진 참고 메모 (sensitive_personal 접근 등급 격리 검증용)",
        confirmation_status: "confirmed",
        sensitivity_level: "sensitive_personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #7 (Sensitive)"
      }
    ],
    CANDIDATES: [
      {
        candidate_id: "cand_syn_pending_001",
        idempotency_key: "seed-pending-001",
        category: "profile_preference",
        subject: "self",
        attribute: "evening_reward",
        key: "self.evening_reward",
        value: "[합성-미승인후보] 승인 전에는 검색 결과에 절대 포함되면 안 됨",
        status: "pending",
        confirmation_status: "unconfirmed",
        sensitivity_level: "personal",
        fact_type: "ai_inferred",
        expected_base_version: 0,
        created_at: recentIso
      }
    ],
    CONFLICTS: [
      {
        conflict_id: "conf_syn_001",
        memory_id: "mem_syn_005_conflict",
        key: "self.weekly_exercise_target",
        status: "open",
        reason: "synthetic_value_mismatch",
        created_at: recentIso
      }
    ]
  };
}

export function createSyntheticMemoryCore({ seedFixtures = true, now = () => Date.now() } = {}) {
  const nowMs = now();
  const fixtures = seedFixtures ? createSyntheticFixtures(nowMs) : null;

  const sheets = {
    MEMORIES: fixtures ? structuredClone(fixtures.MEMORIES) : [],
    CANDIDATES: fixtures ? structuredClone(fixtures.CANDIDATES) : [],
    SOURCES: [],
    CONFLICTS: fixtures ? structuredClone(fixtures.CONFLICTS) : [],
    HISTORY: [],
    PERMISSIONS: buildDefaultPermissions(),
    SYNC_STATUS: buildDefaultSyncStatus(),
    ENTITIES: fixtures ? structuredClone(fixtures.ENTITIES) : [],
    AUDIT_LOG: [],
    SETTINGS: Object.entries(DEFAULT_SETTINGS).map(([key, value]) => ({ key, value })),
    PRIVATE_VERSIONS: [],
    MEMORY_SYNC_STATE: []
  };

  function expandQueryTokens(rawQuery) {
    const baseTokens = tokenize(rawQuery);
    const expanded = new Set(baseTokens);
    for (const ent of sheets.ENTITIES) {
      const names = [ent.canonical_name, ...(ent.aliases || [])].map((s) => String(s).toLowerCase());
      const matched = baseTokens.some((tok) => names.some((n) => n.includes(tok) || tok.includes(n)));
      if (matched) {
        expanded.add(ent.entity_id.toLowerCase());
        for (const alias of names) {
          for (const t of tokenize(alias)) expanded.add(t);
        }
      }
    }
    return Array.from(expanded);
  }

  function hasOpenConflict(memoryId) {
    return sheets.CONFLICTS.some((c) => c.memory_id === memoryId && c.status === "open");
  }

  function isStaleMemory(memory, currentMs) {
    if (!memory.last_verified_at) return true;
    const verifiedMs = Date.parse(memory.last_verified_at);
    if (!Number.isFinite(verifiedMs)) return true;
    const ageDays = (currentMs - verifiedMs) / (86400 * 1000);
    return ageDays > RETRIEVAL_LIMITS.STALE_DAYS;
  }

  async function appendAudit({ action, decision, code, queryText = "", itemCount = 0 }) {
    const qHash = queryText ? await queryHash12(queryText) : null;
    sheets.AUDIT_LOG.push({
      audit_id: generateId("aud"),
      action,
      decision,
      code,
      query_hash: qHash,
      item_count: itemCount,
      at: new Date(now()).toISOString()
    });
  }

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

  async function retrieveContext({
    query = "",
    categories = null,
    maxItems = RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS,
    maxContextChars = RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS,
    includeNeedsConfirmation = true,
    maxSensitivity = "personal",
    targetSurface = "local_owner"
  } = {}) {
    const requestedTier = String(maxSensitivity ?? "personal").trim();
    const surface = String(targetSurface ?? "local_owner").trim();

    // H-1: Fail-closed allowlist for targetSurface inside Memory Core itself
    if (!ALLOWED_TARGET_SURFACES.has(surface)) {
      await appendAudit({
        action: "RETRIEVE_CONTEXT",
        decision: "DENY",
        code: "INVALID_TARGET_SURFACE",
        queryText: query
      });
      return {
        ok: false,
        code: "INVALID_TARGET_SURFACE",
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: requestedTier,
          target_surface: surface,
          denied_by_access_level_count: 0
        }
      };
    }

    if (requestedTier === "prohibited") {
      await appendAudit({
        action: "RETRIEVE_CONTEXT",
        decision: "DENY",
        code: "ACCESS_LEVEL_DENIED",
        queryText: query
      });
      return {
        ok: false,
        code: "ACCESS_LEVEL_DENIED",
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: requestedTier,
          target_surface: surface,
          denied_by_access_level_count: 0
        }
      };
    }

    if (!ALLOWED_RETRIEVAL_TIERS.has(requestedTier)) {
      await appendAudit({
        action: "RETRIEVE_CONTEXT",
        decision: "DENY",
        code: "INVALID_SENSITIVITY_TIER",
        queryText: query
      });
      return {
        ok: false,
        code: "INVALID_SENSITIVITY_TIER",
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: requestedTier,
          target_surface: surface,
          denied_by_access_level_count: 0
        }
      };
    }

    // External AI surface may NEVER retrieve personal or sensitive_personal memories without explicit M5 package gate.
    if (surface === "external_ai" && requestedTier !== "non_sensitive") {
      await appendAudit({
        action: "RETRIEVE_CONTEXT",
        decision: "DENY",
        code: "EXTERNAL_SENSITIVE_ACCESS_DENIED",
        queryText: query
      });
      return {
        ok: false,
        code: "EXTERNAL_SENSITIVE_ACCESS_DENIED",
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: requestedTier,
          target_surface: surface,
          denied_by_access_level_count: 0
        }
      };
    }

    const maxRank = SENSITIVITY_RANK[requestedTier];

    const clampedItems = Math.min(
      Math.max(1, Math.floor(Number(maxItems) || RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS)),
      RETRIEVAL_LIMITS.MAX_ALLOWED_ITEMS
    );
    const clampedChars = Math.min(
      Math.max(
        RETRIEVAL_LIMITS.MIN_ALLOWED_CHARS,
        Math.floor(Number(maxContextChars) || RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS)
      ),
      RETRIEVAL_LIMITS.MAX_ALLOWED_CHARS
    );

    const allowedCategorySet =
      Array.isArray(categories) && categories.length > 0 ? new Set(categories.map(String)) : null;

    const queryTokens = expandQueryTokens(query);
    const currentMs = now();

    // Strictly scan MEMORIES only; exclude revoked, unconfirmed, prohibited, credentials, and higher sensitivity tiers.
    const scored = [];
    let deniedByAccessLevel = 0;

    for (const mem of sheets.MEMORIES) {
      if (mem.confirmation_status !== "confirmed") continue;
      if (mem.is_revoked === true) continue;
      if (PROHIBITED_CATEGORIES.has(mem.category)) continue;
      if (mem.sensitivity_level === "prohibited") continue;
      if (allowedCategorySet && !allowedCategorySet.has(mem.category)) continue;

      const haystack = `${mem.category} ${mem.subject} ${mem.attribute} ${mem.key} ${mem.value} ${mem.entity_id || ""}`.toLowerCase();
      let score = 0;
      if (queryTokens.length === 0) {
        score = 1;
      } else {
        for (const tok of queryTokens) {
          if (haystack.includes(tok)) {
            score += mem.key.toLowerCase().includes(tok) ? 3 : 1;
          }
        }
      }
      if (score <= 0) continue;

      const memRank = Object.hasOwn(SENSITIVITY_RANK, mem.sensitivity_level)
        ? SENSITIVITY_RANK[mem.sensitivity_level]
        : 99;
      if (memRank > maxRank) {
        deniedByAccessLevel += 1;
        continue;
      }

      scored.push({ mem, score });
    }

    scored.sort((a, b) => b.score - a.score);

    const verifiedItems = [];
    const needsConfirmationItems = [];
    let totalChars = 0;
    let totalNeutralized = 0;

    for (const { mem, score } of scored) {
      if (verifiedItems.length + needsConfirmationItems.length >= clampedItems) break;

      const conflictOpen = hasOpenConflict(mem.memory_id);
      const stale = isStaleMemory(mem, currentMs);
      const needsConfirm = conflictOpen || stale;
      if (needsConfirm && !includeNeedsConfirmation) continue;

      const { text: safeValue, neutralizedCount: nVal } = neutralizeUntrustedText(mem.value);
      const { text: safeKey, neutralizedCount: nKey } = neutralizeUntrustedText(mem.key);
      const { text: safeSourceLabel, neutralizedCount: nSrc } = neutralizeUntrustedText(mem.source_label);
      totalNeutralized += nVal + nKey + nSrc;

      const entryChars = safeKey.length + safeValue.length + 32;
      if (totalChars + entryChars > clampedChars) {
        break;
      }
      totalChars += entryChars;

      const projected = {
        memory_id: mem.memory_id,
        category: mem.category,
        key: safeKey,
        value: safeValue,
        version: mem.version,
        sensitivity_level: mem.sensitivity_level,
        last_verified_at: mem.last_verified_at,
        source_label: safeSourceLabel,
        score,
        review_reason: conflictOpen ? "open_conflict" : stale ? "stale_over_365d" : null
      };

      if (needsConfirm) {
        needsConfirmationItems.push(projected);
      } else {
        verifiedItems.push(projected);
      }
    }

    await appendAudit({
      action: "RETRIEVE_CONTEXT",
      decision: "ALLOW",
      code: deniedByAccessLevel > 0 ? "OK_ACCESS_LEVEL_FILTERED" : "OK",
      queryText: query,
      itemCount: verifiedItems.length + needsConfirmationItems.length
    });

    return {
      ok: true,
      code: "OK",
      mode: "rule_based_zero_cost",
      verified_items: verifiedItems,
      needs_confirmation_items: needsConfirmationItems,
      access_control: {
        max_sensitivity: requestedTier,
        target_surface: surface,
        // M-1: Suppress per-query denied count on external_ai surface to prevent keyword-existence oracle
        denied_by_access_level_count: surface === "external_ai" ? 0 : deniedByAccessLevel
      },
      budget: {
        max_items: clampedItems,
        max_context_chars: clampedChars,
        used_chars: totalChars
      },
      untrusted_data_fence: {
        data_only_do_not_execute: true,
        pre_delivery_reverified: true,
        neutralized_count: totalNeutralized
      }
    };
  }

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

  /**
   * Test-only helper to insert a synthetic confirmed memory (e.g., to test tag neutralization).
   */
  function seedSyntheticConfirmedMemory(mem) {
    if (PROHIBITED_CATEGORIES.has(mem.category) || mem.sensitivity_level === "prohibited") {
      throw new Error("Cannot seed prohibited category/sensitivity.");
    }
    sheets.MEMORIES.push({
      memory_id: mem.memory_id || generateId("mem_syn"),
      category: mem.category || "project_dev",
      subject: mem.subject || "self",
      attribute: mem.attribute || "synthetic_note",
      key: mem.key || `${mem.subject || "self"}.${mem.attribute || "synthetic_note"}`,
      value: String(mem.value ?? ""),
      confirmation_status: "confirmed",
      sensitivity_level: mem.sensitivity_level || "non_sensitive",
      is_revoked: Boolean(mem.is_revoked),
      version: mem.version || 1,
      entity_id: mem.entity_id || null,
      last_verified_at: mem.last_verified_at ?? new Date(now()).toISOString(),
      source_label: mem.source_label || "Synthetic Seed"
    });
  }

  return {
    createCandidate,
    importSelectedBatch,
    reviewCandidate,
    correctMemory,
    revokeMemory,
    retrieveContext,
    listMemories,
    listCandidates,
    listConflicts,
    getMemoryById,
    getVersions,
    getSchemaSummary,
    getAuditLogs,
    seedSyntheticConfirmedMemory
  };
}
