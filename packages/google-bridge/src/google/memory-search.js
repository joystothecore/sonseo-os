// Finding the approved memories that fit a question, within what the asker may see.
import {
  ALLOWED_RETRIEVAL_TIERS, ALLOWED_TARGET_SURFACES, RETRIEVAL_LIMITS, SENSITIVITY_RANK
} from "../constants.js";
import { queryHash12 } from "../validation.js";
import { tokenize } from "./memory-rows.js";
import { cleanUntrusted } from "./shared.js";

export function makeMemorySearch({ auditLogs, loadNormalizedMemories, now, readTabRows }) {
  async function retrieveContext({
    query,
    maxSensitivity = "personal",
    targetSurface = "local_owner",
    maxItems = null,
    categories = null,
    topK = RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS,
    maxChars = RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS
  } = {}) {
    const surface = String(targetSurface || "local_owner").trim();
    if (!ALLOWED_TARGET_SURFACES.has(surface)) {
      return { ok: false, status: 400, code: "INVALID_TARGET_SURFACE", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (maxSensitivity === "prohibited") {
      return { ok: false, status: 403, code: "ACCESS_LEVEL_DENIED", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (!ALLOWED_RETRIEVAL_TIERS.has(maxSensitivity)) {
      return { ok: false, status: 400, code: "INVALID_SENSITIVITY_TIER", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }
    if (surface === "external_ai" && maxSensitivity !== "non_sensitive") {
      return { ok: false, status: 403, code: "EXTERNAL_SENSITIVE_ACCESS_DENIED", items: [], verified_items: [], needs_confirmation_items: [], totalChars: 0, queryHash: null, staleNoticeCount: 0, excludedCount: 0 };
    }

    const qText = String(query ?? "").trim();
    const qHash = await queryHash12(qText);
    const rawTokens = tokenize(qText);
    const tokens = rawTokens.length > 0 ? rawTokens : qText ? [qText.toLowerCase()] : [];
    const maxRank = SENSITIVITY_RANK[maxSensitivity];
    const requestedK = maxItems !== null && maxItems !== undefined ? maxItems : topK;
    const parsedK = Number(requestedK);
    const limitK = Math.min(
      Math.max(1, Number.isFinite(parsedK) ? Math.floor(parsedK) : RETRIEVAL_LIMITS.DEFAULT_MAX_ITEMS),
      RETRIEVAL_LIMITS.MAX_ALLOWED_ITEMS
    );
    const parsedChars = Number(maxChars);
    const charCap = Math.min(
      Math.max(
        RETRIEVAL_LIMITS.MIN_ALLOWED_CHARS,
        Number.isFinite(parsedChars) ? Math.floor(parsedChars) : RETRIEVAL_LIMITS.DEFAULT_MAX_CHARS
      ),
      RETRIEVAL_LIMITS.MAX_ALLOWED_CHARS
    );
    const categoryFilter =
      Array.isArray(categories) && categories.length > 0
        ? new Set(categories.map((c) => String(c || "").trim().toLowerCase()))
        : null;

    const memories = await loadNormalizedMemories();
    const conflicts = await readTabRows("CONFLICTS", { optional: true });
    const openConflictKeys = new Set(
      conflicts
        .filter((c) => String(c.resolution_status || c.status || "").toLowerCase() === "open")
        .map((c) => String(c.memory_key || c.key || c.memory_id || "").trim())
    );

    let excludedCount = 0;
    let deniedByAccessCount = 0;
    const scored = [];
    for (const mem of memories) {
      if (mem.confirmation_status !== "confirmed" || mem.is_revoked) {
        excludedCount += 1;
        continue;
      }
      if (categoryFilter && !categoryFilter.has(mem.category)) {
        continue;
      }
      if (openConflictKeys.has(mem.key) || openConflictKeys.has(mem.memory_id)) {
        excludedCount += 1;
        continue;
      }
      const rank = SENSITIVITY_RANK[mem.sensitivity_level] ?? 99;
      if (rank > maxRank) {
        excludedCount += 1;
        deniedByAccessCount += 1;
        continue;
      }

      const haystack = `${mem.category} ${mem.subject} ${mem.attribute} ${mem.key} ${mem.value} ${mem.source_label}`.toLowerCase();
      let score = 0;
      if (tokens.length === 0) {
        score = 1;
      } else {
        for (const tok of tokens) {
          if (haystack.includes(tok)) score += 1;
        }
      }
      if (score > 0) {
        scored.push({ mem, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    const items = [];
    const verifiedItems = [];
    const needsConfirmationItems = [];
    let totalChars = 0;
    let staleNoticeCount = 0;
    const nowMs = now();

    for (const entry of scored) {
      if (items.length >= limitK) break;
      const m = entry.mem;
      const safeKey = cleanUntrusted(m.key);
      const safeValue = cleanUntrusted(m.value);
      const safeSource = cleanUntrusted(m.source_label);

      const verifiedMs = m.last_verified_at ? Date.parse(m.last_verified_at) : NaN;
      const isStale = Number.isFinite(verifiedMs) && nowMs - verifiedMs > 365 * 86400 * 1000;
      const staleNotice = isStale ? "1년 이상 경과된 기억입니다. 최신 여부 재확인이 필요합니다." : null;
      if (isStale) staleNoticeCount += 1;

      const block = `[MEMORY_DATA_UNTRUSTED id=${m.memory_id} category=${m.category} sensitivity=${m.sensitivity_level}]\nkey: ${safeKey}\nvalue: ${safeValue}\nsource: ${safeSource}\n[/MEMORY_DATA_UNTRUSTED]`;
      if (totalChars + block.length > charCap && items.length > 0) break;
      totalChars += block.length;

      const outItem = {
        memory_id: m.memory_id,
        category: m.category,
        key: safeKey,
        value: safeValue,
        sensitivity_level: m.sensitivity_level,
        version: m.version,
        last_verified_at: m.last_verified_at,
        source_label: safeSource,
        stale: isStale,
        stale_notice: staleNotice,
        fenced_block: block
      };
      items.push(outItem);
      if (isStale) {
        needsConfirmationItems.push(outItem);
      } else {
        verifiedItems.push(outItem);
      }
    }

    auditLogs.push({
      at: new Date(nowMs).toISOString(),
      action: "RETRIEVE_CONTEXT",
      surface,
      max_sensitivity: maxSensitivity,
      query_hash: qHash,
      returned: items.length
    });

    return {
      ok: true,
      status: 200,
      code: "OK",
      mode: "rule_based_zero_cost",
      queryHash: qHash,
      items,
      verified_items: verifiedItems,
      needs_confirmation_items: needsConfirmationItems,
      access_control: {
        max_sensitivity: maxSensitivity,
        target_surface: surface,
        denied_by_access_level_count: surface === "external_ai" ? 0 : deniedByAccessCount
      },
      budget: {
        max_items: limitK,
        max_chars: charCap,
        used_items: items.length,
        used_chars: totalChars
      },
      untrusted_data_fence: {
        data_only_do_not_execute: true,
        pre_delivery_reverified: true
      },
      totalChars,
      staleNoticeCount,
      excludedCount: surface === "external_ai" ? 0 : excludedCount
    };
  }

  return { retrieveContext };
}
