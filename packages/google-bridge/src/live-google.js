/**
 * SONSEO OS — Live Google Bridge Adapters (M4-01 ~ M4-03 / M4-08 P0)
 *
 * Pure Fetch + Web Crypto adapters for Cloudflare Workers & Node 22:
 * 1. createGoogleOAuthClient: refresh_token -> short-lived access_token with
 *    in-flight deduplication and fail-closed invalid_grant handling (zero infinite retries).
 * 2. createLiveGoogleCalendarTasks: Google Calendar v3 + Google Tasks v1 with
 *    mandatory approvalId + idempotencyKey and single-shot no-retry writes.
 * 3. createLiveGoogleMemoryCore: Google Sheets v4 (12-sheet SONSEO_MEMORY_DB contract)
 *    with strict sensitivity/surface filtering, RAW valueInputOption (no formula injection),
 *    and untrusted text neutralization.
 */

import { MEMORY_CORE_SHEETS } from "./constants.js";
import { googleApiFetch } from "./google/request.js";
import { resolveDateKst } from "./google/shared.js";
import { extractTaskTimeKst } from "./google/task-time.js";
import { taskModel } from "./task-model.js";
import { makeCalendar } from "./google/calendar.js";
import { makeCalendarWrites } from "./google/calendar-writes.js";
import { makeSheets } from "./google/sheets.js";
import { makeMemoryRows } from "./google/memory-rows.js";
import { makeMemorySearch } from "./google/memory-search.js";
import { makeMemoryLists } from "./google/memory-lists.js";
import { makeMemoryCandidates } from "./google/memory-candidates.js";
import { makeMemoryChanges } from "./google/memory-changes.js";

export { createGoogleOAuthClient } from "./google/oauth.js";

const GOOGLE_TASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";

// The task lists last seen with a sign-in, kept as long as the Worker keeps that sign-in.
const taskListMemory = new WeakMap();

/**
 * 2. Live Google Calendar v3 & Google Tasks v1 Adapter (M4-03)
 */
export function createLiveGoogleCalendarTasks({
  oauthClient,
  calendarId = "primary",
  taskListId = "@default",
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now()
} = {}) {
  const safeCalId = encodeURIComponent(String(calendarId || "primary").trim());
  if (oauthClient && !taskListMemory.has(oauthClient)) taskListMemory.set(oauthClient, {});

  const { listEventsInRange, listEventsByDate, listTodayEvents } = makeCalendar({
    fetchFn, now, oauthClient, safeCalId
  });
  const { addApprovedEvent, moveEvent } = makeCalendarWrites({ fetchFn, now, oauthClient, safeCalId });

  return {
    backend: "google_live_workspace",
    moveEvent,
    listTodayEvents,
    listEventsByDate,
    listEventsInRange,

    async listActiveGoals() {
      return [];
    },
    async getPausedTask() {
      return null;
    },
    addApprovedEvent,
    ...taskModel({
      memory: taskListMemory.get(oauthClient),
      defaultList: String(taskListId || "@default").trim(), now,
      today: () => resolveDateKst("today", now()), extractTime: extractTaskTimeKst,
      request: (endpoint, opts) => googleApiFetch(oauthClient, fetchFn, GOOGLE_TASKS_API_BASE + endpoint, {
        ...opts, allowSingleAuthRetry: opts.method === "GET"
      })
    })
  };
}

/**
 * 3. Live Google Sheets Memory Core Adapter (M4-01 / M4-02 / M4-08 P0)
 */
export function createLiveGoogleMemoryCore({
  oauthClient,
  spreadsheetId,
  fetchFn = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  cacheTtlMs = 30_000
} = {}) {
  const auditLogs = [];

  const { invalidateCache, readTabTable, readTabRows, appendTabRow, updateTabRow } = makeSheets({
    cacheTtlMs, fetchFn, now, oauthClient, spreadsheetId
  });
  const { loadNormalizedMemories } = makeMemoryRows({ readTabTable });
  const { retrieveContext } = makeMemorySearch({ auditLogs, loadNormalizedMemories, now, readTabRows });
  const { listMemories, listCandidates, listConflicts } = makeMemoryLists({
    loadNormalizedMemories, now, readTabRows
  });
  const { createCandidate, importSelectedBatch, reviewCandidate } = makeMemoryCandidates({
    appendTabRow, invalidateCache, now, readTabTable, updateTabRow
  });
  const { correctMemory, revokeMemory } = makeMemoryChanges({
    appendTabRow, invalidateCache, loadNormalizedMemories, now, updateTabRow
  });

  return {
    backend: "google_live_sheets",
    retrieveContext,
    listMemories,
    listCandidates,
    listConflicts,
    createCandidate,
    importSelectedBatch,
    reviewCandidate,
    correctMemory,
    revokeMemory,
    async getMemoryById(memoryId) {
      const memories = await loadNormalizedMemories();
      return memories.find((m) => m.memory_id === memoryId) || null;
    },
    async getVersions(memoryId) {
      const rows = await readTabRows("PRIVATE_VERSIONS", { optional: true });
      return rows.filter((r) => String(r.memory_id || "") === memoryId);
    },
    getSchemaSummary() {
      return { backend: "google_live_sheets", sheetCount: MEMORY_CORE_SHEETS.length };
    },
    getAuditLogs() {
      return auditLogs.map((e) => ({ ...e }));
    }
  };
}
