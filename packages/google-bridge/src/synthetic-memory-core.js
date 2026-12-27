/**
 * SONSEO OS — Synthetic Memory Core Store (12-Sheet SONSEO_MEMORY_DB v4 Contract)
 *
 * Used during M1-M3 so all memory retrieval, candidate registration, conflict separation,
 * and audit logging run against 100% synthetic/dummy fixtures without touching live personal data.
 */

import { PROHIBITED_CATEGORIES, DEFAULT_SETTINGS } from "./constants.js";
import { makeMemoryCandidates } from "./synthetic/candidates.js";
import { makeMemoryChanges } from "./synthetic/changes.js";
import {
  buildDefaultPermissions,
  buildDefaultSyncStatus,
  createSyntheticFixtures
} from "./synthetic/fixtures.js";
import { makeMemoryLists } from "./synthetic/lists.js";
import { generateId, makeRecords } from "./synthetic/records.js";
import { makeMemoryReview } from "./synthetic/review.js";
import { makeMemorySearch } from "./synthetic/search.js";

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

  const { appendAudit } = makeRecords({ now, sheets });
  const { retrieveContext } = makeMemorySearch({ appendAudit, now, sheets });
  const {
    listMemories,
    listCandidates,
    listConflicts,
    getMemoryById,
    getVersions,
    getSchemaSummary,
    getAuditLogs
  } = makeMemoryLists({ now, sheets });
  const { createCandidate, importSelectedBatch } = makeMemoryCandidates({ appendAudit, now, sheets });
  const { reviewCandidate } = makeMemoryReview({ appendAudit, now, sheets });
  const { correctMemory, revokeMemory } = makeMemoryChanges({ appendAudit, now, sheets });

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
