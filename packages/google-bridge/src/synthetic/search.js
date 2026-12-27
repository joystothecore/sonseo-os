// Finding the approved memories that fit a question, within what the asker may see.
import {
  PROHIBITED_CATEGORIES,
  SENSITIVITY_RANK,
  ALLOWED_RETRIEVAL_TIERS,
  ALLOWED_TARGET_SURFACES,
  RETRIEVAL_LIMITS
} from "../constants.js";
import { neutralizeUntrustedText } from "../validation.js";

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

export function makeMemorySearch({ appendAudit, now, sheets }) {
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

  return { retrieveContext };
}
