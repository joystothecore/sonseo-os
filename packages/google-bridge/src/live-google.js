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

import {
  ALLOWED_RETRIEVAL_TIERS, ALLOWED_TARGET_SURFACES, CATEGORY_DEFAULT_SENSITIVITY, MEMORY_CORE_SHEETS,
  PROHIBITED_CATEGORIES, RETRIEVAL_LIMITS, SENSITIVITY_RANK, SHAREABLE_LIFE_CATEGORIES
} from "./constants.js";
import { googleApiFetch } from "./google/request.js";
import { cleanUntrusted, generateId, resolveDateKst } from "./google/shared.js";
import { extractTaskTimeKst } from "./google/task-time.js";
import { taskModel } from "./task-model.js";
import {
  hasFormulaInjection, hasSecretContent, isValidIdempotencyKey, queryHash12, validateCandidateInput
} from "./validation.js";
import { makeCalendar } from "./google/calendar.js";
import { makeCalendarWrites } from "./google/calendar-writes.js";

export { createGoogleOAuthClient } from "./google/oauth.js";

const GOOGLE_TASKS_API_BASE = "https://tasks.googleapis.com/tasks/v1";
const GOOGLE_SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const SAFE_SHEET_ID_REGEX = /^[A-Za-z0-9_-]{10,120}$/;

function tokenize(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

function parseBool(val) {
  if (typeof val === "boolean") return val;
  const s = String(val ?? "").trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function columnLetter(colCount) {
  let n = Math.max(1, Math.min(26, Math.floor(Number(colCount) || 13)));
  return String.fromCharCode(64 + n);
}

function buildRowFromHeaders(headers, existingRow, patchFields, fallbackArray) {
  if (!Array.isArray(headers) || headers.length === 0) {
    return fallbackArray;
  }
  return headers.map((h) => {
    if (Object.prototype.hasOwnProperty.call(patchFields, h)) {
      return patchFields[h] === null || patchFields[h] === undefined ? "" : String(patchFields[h]);
    }
    if (existingRow && Object.prototype.hasOwnProperty.call(existingRow, h)) {
      return existingRow[h] === null || existingRow[h] === undefined ? "" : String(existingRow[h]);
    }
    return "";
  });
}

function rowsToObjects(values) {
  if (!Array.isArray(values) || values.length < 2) return [];
  const headers = values[0].map((h) => String(h ?? "").trim().toLowerCase());
  const out = [];
  for (let i = 1; i < values.length; i += 1) {
    const row = values[i];
    if (!Array.isArray(row) || row.every((cell) => String(cell ?? "").trim() === "")) continue;
    const obj = Object.create(null);
    for (let c = 0; c < headers.length; c += 1) {
      if (headers[c]) {
        obj[headers[c]] = row[c] !== undefined ? String(row[c]) : "";
      }
    }
    obj.__rowNumber = i + 1;
    out.push(obj);
  }
  return out;
}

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
  const safeSheetId = String(spreadsheetId || "").trim();
  const sheetCache = new Map();
  const auditLogs = [];
  const idemMap = new Map();

  function assertSpreadsheetId() {
    if (!SAFE_SHEET_ID_REGEX.test(safeSheetId)) {
      const err = new Error("Invalid GOOGLE_MEMORY_SHEET_ID.");
      err.code = "INVALID_MEMORY_SHEET_ID";
      throw err;
    }
  }

  function invalidateCache(tabName = null) {
    if (tabName) {
      sheetCache.delete(tabName);
    } else {
      sheetCache.clear();
    }
  }

  async function readTabTable(tabName, { optional = false } = {}) {
    assertSpreadsheetId();
    const cached = sheetCache.get(tabName);
    if (cached && now() - cached.at < cacheTtlMs) {
      return { headers: cached.headers || [], rows: cached.rows };
    }

    const range = encodeURIComponent(`${tabName}!A1:Z500`);
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "GET",
      allowSingleAuthRetry: true
    });

    if (!res.ok) {
      if (optional && (res.status === 400 || res.status === 404)) {
        return { headers: [], rows: [] };
      }
      const err = new Error(`Google Sheets read failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_READ_FAILED";
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    const rawValues = Array.isArray(data?.values) ? data.values : [];
    const headers = Array.isArray(rawValues[0])
      ? rawValues[0].map((h) => String(h ?? "").trim().toLowerCase())
      : [];
    const rows = rowsToObjects(rawValues);
    sheetCache.set(tabName, { at: now(), headers, rows });
    return { headers, rows };
  }

  async function readTabRows(tabName, opts = {}) {
    const table = await readTabTable(tabName, opts);
    return table.rows;
  }

  async function appendTabRow(tabName, valuesArray) {
    assertSpreadsheetId();
    const range = encodeURIComponent(`${tabName}!A:Z`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "POST",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets append failed (${tabName}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  async function updateTabRow(tabName, rowNumber, valuesArray) {
    assertSpreadsheetId();
    const safeRow = Math.floor(Number(rowNumber));
    if (!Number.isSafeInteger(safeRow) || safeRow < 2) {
      const err = new Error("Invalid sheet row number.");
      err.code = "INVALID_SHEET_ROW_NUMBER";
      throw err;
    }
    const endCol = columnLetter(Math.max(13, valuesArray.length));
    const range = encodeURIComponent(`${tabName}!A${safeRow}:${endCol}${safeRow}`);
    // P0: ALWAYS valueInputOption=RAW so Google Sheets NEVER evaluates formulas
    const url = `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(safeSheetId)}/values/${range}?valueInputOption=RAW`;
    const res = await googleApiFetch(oauthClient, fetchFn, url, {
      method: "PUT",
      allowSingleAuthRetry: false,
      body: { values: [valuesArray] }
    });
    if (!res.ok) {
      const err = new Error(`Google Sheets row update failed (${tabName}!${safeRow}: ${res.status}).`);
      err.code = res.status === 403 ? "GOOGLE_SHEETS_FORBIDDEN" : "GOOGLE_SHEETS_WRITE_FAILED";
      throw err;
    }
    invalidateCache(tabName);
    return res.json().catch(() => ({}));
  }

  function validateSafeMetadata(value) {
    const s = String(value ?? "").trim().slice(0, 200);
    if (hasFormulaInjection(s) || hasSecretContent(s)) {
      return null;
    }
    return s;
  }

  async function loadNormalizedMemories() {
    let sourceTab = "MEMORIES";
    let table = await readTabTable("MEMORIES", { optional: true });
    if (table.rows.length === 0) {
      sourceTab = "M4_APPROVED_EXPORT";
      table = await readTabTable("M4_APPROVED_EXPORT", { optional: true });
    }
    const rawRows = table.rows;
    const seenIds = new Set();
    const normalized = [];

    for (const row of rawRows) {
      const memoryId = String(row.memory_id || row.id || "").trim();
      const category = String(row.category || "project_dev").trim().toLowerCase();
      const subject = String(row.subject || "self").trim();
      const attribute = String(
        row.attribute || row.sub_category || (row.key ? String(row.key).split(".").slice(1).join(".") : "note")
      ).trim();
      const key = String(row.key || `${subject}.${attribute}`).trim();
      const value = String(row.value ?? row.content ?? "").trim();
      const status = String(row.confirmation_status || row.status || "").trim().toLowerCase();
      const defaultSens = CATEGORY_DEFAULT_SENSITIVITY[category] || "personal";
      const rawSens = String(row.sensitivity_level || row.sensitivity || defaultSens).trim().toLowerCase();
      const isRevoked = parseBool(row.is_revoked);

      if (!memoryId || seenIds.has(memoryId) || !value) continue;
      if (PROHIBITED_CATEGORIES.has(category) || rawSens === "prohibited" || defaultSens === "prohibited") continue;
      if (hasFormulaInjection(value) || hasSecretContent(value)) continue;
      if (hasFormulaInjection(key) || hasSecretContent(key)) continue;

      // H-2 P0: Prevent sensitivity downgrade below category baseline
      const effectiveSensitivity =
        ALLOWED_RETRIEVAL_TIERS.has(rawSens) &&
        (SENSITIVITY_RANK[rawSens] ?? 0) >= (SENSITIVITY_RANK[defaultSens] ?? 0)
          ? rawSens
          : defaultSens;

      seenIds.add(memoryId);
      normalized.push({
        memory_id: memoryId,
        category,
        subject,
        attribute,
        key,
        value,
        confirmation_status: status || "pending",
        sensitivity_level: effectiveSensitivity,
        is_revoked: isRevoked,
        version: Math.max(1, Number(row.version) || 1),
        entity_id: row.entity_id || null,
        last_verified_at: row.last_verified_at || row.updated_at || row.recorded_at || null,
        source_label: String(row.source_label || row.source_id || "Google Memory Core"),
        __rowNumber: row.__rowNumber,
        __tabName: sourceTab,
        __headers: table.headers,
        __rawRow: row
      });
    }
    return normalized;
  }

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

  async function listMemories({
    category = null,
    categories: allowedCategories = null,
    query = "",
    limit = 200,
    excludeOpenConflicts = false,
    excludeStale = false
  } = {}) {
    const memories = await loadNormalizedMemories();
    const catFilter = category && category !== "all" ? String(category).trim().toLowerCase() : null;
    if (catFilter && !SHAREABLE_LIFE_CATEGORIES.includes(catFilter)) {
      return { ok: false, status: 400, code: "INVALID_CATEGORY", categories: {}, total_count: 0, items: [] };
    }
    const allowedCatSet = Array.isArray(allowedCategories)
      ? new Set(allowedCategories.map((c) => String(c || "").trim().toLowerCase()).filter(Boolean))
      : null;

    let openConflictKeys = null;
    if (excludeOpenConflicts) {
      const conflicts = await listConflicts({ status: "open" });
      openConflictKeys = new Set(conflicts.map((c) => String(c.memory_key || "").trim()).filter(Boolean));
    }

    const qText = String(query ?? "").trim().toLowerCase();
    const rawTokens = tokenize(qText);
    const tokens = rawTokens.length > 0 ? rawTokens : qText ? [qText] : [];
    const safeLimit = Math.min(Math.max(1, Math.floor(Number(limit) || 200)), 500);
    const nowMs = now();
    const staleThresholdMs = RETRIEVAL_LIMITS.STALE_DAYS * 86400_000;

    const categories = Object.create(null);
    for (const c of SHAREABLE_LIFE_CATEGORIES) categories[c] = 0;

    const active = [];
    for (const m of memories) {
      if (m.confirmation_status !== "confirmed" || m.is_revoked) continue;
      if (!SHAREABLE_LIFE_CATEGORIES.includes(m.category)) continue;
      if (m.sensitivity_level === "prohibited") continue;
      if (hasFormulaInjection(m.value) || hasSecretContent(m.value) || hasFormulaInjection(m.key) || hasSecretContent(m.key)) {
        continue;
      }
      if (openConflictKeys && (openConflictKeys.has(m.key) || openConflictKeys.has(m.memory_id))) {
        continue;
      }
      const verifiedMs = Date.parse(m.last_verified_at || "");
      const isStale = Number.isFinite(verifiedMs) && nowMs - verifiedMs > staleThresholdMs;
      if (excludeStale && isStale) continue;
      categories[m.category] = (categories[m.category] || 0) + 1;
      active.push({ ...m, stale: isStale });
    }

    const filtered = [];
    for (const m of active) {
      if (catFilter && m.category !== catFilter) continue;
      if (allowedCatSet && !allowedCatSet.has(m.category)) continue;
      if (tokens.length > 0) {
        const hay = `${m.category} ${m.subject} ${m.attribute} ${m.key} ${m.value} ${m.source_label}`.toLowerCase();
        if (!tokens.some((tok) => hay.includes(tok))) continue;
      }
      filtered.push({
        memory_id: m.memory_id,
        category: m.category,
        key: cleanUntrusted(m.key),
        value: cleanUntrusted(m.value),
        sensitivity_level: m.sensitivity_level,
        version: m.version,
        stale: m.stale,
        last_verified_at: m.last_verified_at,
        source_label: cleanUntrusted(m.source_label)
      });
    }

    return {
      ok: true,
      status: 200,
      code: "OK",
      categories,
      total_count: active.length,
      count: Math.min(filtered.length, safeLimit),
      items: filtered.slice(0, safeLimit)
    };
  }

  function resolveCandidateStatus(r) {
    const raw = String(r.review_status || r.status || "").trim().toLowerCase();
    if (raw) return raw;
    if (String(r.reviewed_at || "").trim()) return "reviewed";
    return "pending";
  }

  async function listCandidates({ status = "pending" } = {}) {
    const rows = await readTabRows("CANDIDATES", { optional: true });
    const target = String(status || "pending").trim().toLowerCase();
    return rows
      .filter((r) => {
        const rowStatus = resolveCandidateStatus(r);
        if (target && target !== "all" && rowStatus !== target) return false;
        const cat = String(r.category || "").trim().toLowerCase();
        const sens = String(r.sensitivity_level || "").trim().toLowerCase();
        const rawVal = String(r.proposed_value ?? r.value ?? "");
        const rawKey = String(r.key ?? "");
        if (PROHIBITED_CATEGORIES.has(cat) || sens === "prohibited") return false;
        if (hasFormulaInjection(rawVal) || hasSecretContent(rawVal) || hasFormulaInjection(rawKey) || hasSecretContent(rawKey)) {
          return false;
        }
        return true;
      })
      .map((r) => {
        const rowStatus = resolveCandidateStatus(r);
        const attr = String(
          r.attribute || r.sub_category || (r.key ? String(r.key).split(".").slice(1).join(".") : "note")
        );
        return {
          candidate_id: String(r.candidate_id || r.id || ""),
          category: String(r.category || "project_dev"),
          subject: String(r.subject || "self"),
          attribute: attr,
          key: cleanUntrusted(String(r.key || `${r.subject || "self"}.${attr}`)),
          value: cleanUntrusted(String(r.proposed_value ?? r.value ?? "")),
          sensitivity_level: String(r.sensitivity_level || "personal"),
          status: rowStatus,
          source_label: cleanUntrusted(String(r.source_label || r.source_id || "Google Sheets")),
          created_at: String(r.created_at || r.recorded_at || "")
        };
      });
  }

  async function listConflicts({ status = "open" } = {}) {
    const rows = await readTabRows("CONFLICTS", { optional: true });
    const target = String(status || "open").trim().toLowerCase();
    return rows
      .filter((r) => {
        const rowStatus = String(r.resolution_status || r.status || "open").trim().toLowerCase();
        return !target || target === "all" || rowStatus === target;
      })
      .map((r) => ({
        conflict_id: String(r.conflict_id || r.id || ""),
        memory_key: cleanUntrusted(String(r.memory_key || r.key || r.memory_id || "")),
        existing_value: cleanUntrusted(String(r.existing_value || "")),
        proposed_value: cleanUntrusted(String(r.proposed_value || "")),
        status: String(r.resolution_status || r.status || "open"),
        created_at: String(r.created_at || r.proposed_recorded_at || "")
      }));
  }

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
