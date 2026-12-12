import { MEMORY_CATEGORY_LABELS } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { validateIncludeCategories, safeFilterShareableMemories, groupMemoriesByCategory } from "../request-helpers.js";

export async function handleSharedProfile({ method, store, ownerId, requestId, request, safeAudit, nowFn, memoryCore }) {
  if (method === "GET") {
    const hist =
      typeof store.getLatestSharedProfile === "function"
        ? await store.getLatestSharedProfile({ ownerId })
        : { latest: null, version_count: 0 };
    return jsonResponse({ ok: true, ...hist, request_id: requestId }, { status: 200, requestId });
  }
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  let bodyData = {};
  if (request.body) {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok && parsed.code !== "EMPTY_BODY") {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    bodyData = parsed.ok ? parsed.data || {} : {};
  }
  const catCheck = validateIncludeCategories(bodyData.include_categories);
  if (!catCheck.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "M5_SHARED_PROFILE_CATEGORY_DENY",
      decision: "DENY",
      code: catCheck.code
    });
    return jsonResponse({ ok: false, code: catCheck.code, request_id: requestId }, { status: catCheck.status, requestId });
  }

  const nowIso = new Date(nowFn()).toISOString();
  const prev =
    typeof store.getLatestSharedProfile === "function"
      ? await store.getLatestSharedProfile({ ownerId })
      : { version_count: 0 };
  const nextRev = Number(prev?.version_count || 0) + 1;

  let rawItems = [];
  let accessTier = "non_sensitive";
  let excludedTiers = ["personal", "sensitive_personal", "prohibited", "credentials", "pending", "revoked"];
  let includedCategories = ["project_dev"];

  if (catCheck.explicit) {
    accessTier = "owner_selected_categories";
    excludedTiers = ["credentials", "passwords_accounts_secrets", "prohibited", "pending", "revoked"];
    includedCategories = catCheck.categories;
    if (catCheck.categories.length > 0) {
      if (typeof memoryCore.listMemories === "function") {
        const listed = await memoryCore.listMemories({
          categories: catCheck.categories,
          excludeOpenConflicts: true,
          excludeStale: true,
          limit: 200
        });
        rawItems = Array.isArray(listed?.items) ? listed.items : [];
      } else {
        const memRes = await memoryCore.retrieveContext({
          query: "",
          maxSensitivity: "sensitive_personal",
          targetSurface: "local_owner",
          topK: 30
        });
        rawItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
      }
    }
  } else {
    const memRes = await memoryCore.retrieveContext({
      query: "",
      maxSensitivity: "non_sensitive",
      targetSurface: "external_ai",
      topK: 10
    });
    rawItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
  }

  const items = safeFilterShareableMemories(
    rawItems,
    catCheck.explicit ? new Set(catCheck.categories) : null
  );
  const activeGoals = typeof store.listGoals === "function" ? await store.listGoals({ ownerId, status: "active" }) : [];
  const compactMemories = items.map((m) => ({
    memory_id: m.memory_id,
    category: m.category,
    category_label: MEMORY_CATEGORY_LABELS[m.category] || m.category,
    key: m.key,
    value: m.value,
    version: m.version
  }));
  const profile = {
    version: `sp_v${nextRev}_${nowIso.slice(0, 10).replace(/-/g, "")}`,
    generated_at: nowIso,
    approved_at: nowIso,
    access_tier: accessTier,
    included_categories: includedCategories,
    included_count: compactMemories.length,
    excluded_tiers: excludedTiers,
    auto_sync_supported: false,
    sync_policy:
      "공식 ChatGPT·Gemini 앱의 자체 메모리 직접 수정/자동 동기화는 미지원이며, 소유자가 선택한 카테고리의 승인 기억을 비밀번호·계좌번호·카드번호·API키 자동 차단 후 수동 전달합니다.",
    memories: compactMemories,
    memories_by_category: groupMemoriesByCategory(compactMemories),
    goals: activeGoals.slice(0, 3).map((g) => ({
      id: g.id,
      title: g.title,
      importance: g.importance
    }))
  };
  let savedRecord = null;
  if (typeof store.saveSharedProfile === "function") {
    savedRecord = await store.saveSharedProfile({
      ownerId,
      version: profile.version,
      accessTier: profile.access_tier,
      includedCount: profile.included_count,
      profile,
      approvedAt: nowIso,
      nowIso
    });
  }
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "M5_SHARED_PROFILE_GENERATE",
    decision: "ALLOW",
    code: "OK"
  });
  return jsonResponse(
    { ok: true, profile, record_id: savedRecord?.id || null, version_count: nextRev, request_id: requestId },
    { status: 200, requestId }
  );
}
