import { buildPurposeMemoryView, VALID_PURPOSE_VIEW_KEYS } from "@sonseo/core";
import { MEMORY_CATEGORY_LABELS } from "@sonseo/google-bridge";
import { jsonResponse } from "../security.js";
import {
  SHAREABLE_LIFE_CATEGORY_SET,
  safeFilterShareableMemories,
  validateSensitivityAndSurface
} from "../request-helpers.js";

export async function handleMemorySearch({ method, requestId, url, safeAudit, store, core }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const query = url.searchParams.get("q") || "";
  const maxItems = Number(url.searchParams.get("maxItems") || 5);
  const sensCheck = validateSensitivityAndSurface(
    url.searchParams.get("maxSensitivity") ?? "personal",
    url.searchParams.get("surface") ?? "local_owner"
  );
  if (!sensCheck.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "MEMORY_SEARCH_ACCESS_LEVEL",
      decision: "DENY",
      code: sensCheck.code
    });
    return jsonResponse({ ok: false, code: sensCheck.code, request_id: requestId }, { status: sensCheck.status, requestId });
  }

  const result = await core.searchMemory({
    query,
    maxItems,
    maxSensitivity: sensCheck.maxSensitivity,
    targetSurface: sensCheck.surface
  });
  return jsonResponse({ ...result, request_id: requestId }, { status: 200, requestId });
}

export async function handleMemoryList({ method, requestId, url, safeAudit, store, memoryCore, core }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawCategory = String(url.searchParams.get("category") ?? "").trim().toLowerCase();
  if (rawCategory === "credentials") {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "MEMORY_LIST_CREDENTIALS_BLOCKED",
      decision: "DENY",
      code: "CREDENTIALS_HARD_BLOCKED"
    });
    return jsonResponse({ ok: false, code: "CREDENTIALS_HARD_BLOCKED", request_id: requestId }, { status: 403, requestId });
  }
  if (rawCategory && rawCategory !== "all" && !SHAREABLE_LIFE_CATEGORY_SET.has(rawCategory)) {
    return jsonResponse({ ok: false, code: "INVALID_CATEGORY", request_id: requestId }, { status: 400, requestId });
  }
  const query = url.searchParams.get("q") || "";
  const limitRaw = Number(url.searchParams.get("limit") || 200);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, limitRaw), 500) : 200;
  try {
    if (typeof memoryCore.listMemories === "function") {
      const listed = await memoryCore.listMemories({
        category: rawCategory && rawCategory !== "all" ? rawCategory : null,
        query,
        limit
      });
      const safeItems = safeFilterShareableMemories(listed.items || []);
      return jsonResponse(
        {
          ok: true,
          categories: listed.categories || {},
          category_labels: MEMORY_CATEGORY_LABELS,
          total_count: listed.total_count ?? safeItems.length,
          count: safeItems.length,
          items: safeItems,
          degraded: false,
          request_id: requestId
        },
        { status: 200, requestId }
      );
    }
    const fallback = await core.searchMemory({
      query,
      maxItems: limit,
      maxSensitivity: "sensitive_personal",
      targetSurface: "local_owner"
    });
    const safeItems = safeFilterShareableMemories(
      fallback.verified_items || [],
      rawCategory && rawCategory !== "all" ? new Set([rawCategory]) : null
    );
    return jsonResponse(
      {
        ok: true,
        categories: {},
        category_labels: MEMORY_CATEGORY_LABELS,
        total_count: safeItems.length,
        count: safeItems.length,
        items: safeItems,
        degraded: Boolean(fallback.degraded),
        request_id: requestId
      },
      { status: 200, requestId }
    );
  } catch {
    return jsonResponse(
      {
        ok: false,
        code: "MEMORY_LIST_FALLBACK",
        categories: {},
        category_labels: MEMORY_CATEGORY_LABELS,
        total_count: 0,
        count: 0,
        items: [],
        degraded: true,
        request_id: requestId
      },
      { status: 200, requestId }
    );
  }
}

export async function handleMemoryViews({ method, requestId, url, memoryCore, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawView = String(url.searchParams.get("view") ?? "direction").trim().toLowerCase();
  if (!VALID_PURPOSE_VIEW_KEYS.has(rawView)) {
    return jsonResponse({ ok: false, code: "INVALID_MEMORY_VIEW", request_id: requestId }, { status: 400, requestId });
  }
  const query = url.searchParams.get("q") || "";
  let rawMemories = [];
  let openConflicts = [];
  let degraded = false;
  try {
    if (typeof memoryCore.listMemories === "function") {
      const listed = await memoryCore.listMemories({ limit: 500 });
      rawMemories = safeFilterShareableMemories(listed?.items || []);
    }
    if (typeof memoryCore.listConflicts === "function") {
      const cf = await memoryCore.listConflicts();
      openConflicts = Array.isArray(cf?.items) ? cf.items : Array.isArray(cf) ? cf : [];
    }
  } catch {
    degraded = true;
  }
  const goals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId }) : [];
  const memos =
    typeof store.searchMemos === "function"
      ? await store.searchMemos({ ownerId, query: "", limit: 100 })
      : [];
  const recoveryTasks =
    typeof store.listRecoveryTasks === "function" ? await store.listRecoveryTasks({ ownerId }) : [];
  const recoverySessions =
    typeof store.listRecoverySessions === "function" ? await store.listRecoverySessions({ ownerId, limit: 50 }) : [];
  const timerList =
    typeof store.listTimerSessions === "function" ? await store.listTimerSessions({ ownerId, limit: 20 }) : { items: [] };

  const projected = buildPurposeMemoryView({
    view: rawView,
    query,
    memories: rawMemories,
    goals,
    memos,
    recoveryTasks,
    recoverySessions,
    timerSessions: timerList?.items || [],
    conflicts: openConflicts
  });
  return jsonResponse({ ...projected, degraded, request_id: requestId }, { status: 200, requestId });
}
