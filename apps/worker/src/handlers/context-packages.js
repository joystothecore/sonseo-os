import { MEMORY_CATEGORY_LABELS, SHAREABLE_LIFE_CATEGORIES } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { validateIncludeCategories, safeFilterShareableMemories, groupMemoriesByCategory } from "../request-helpers.js";

const MAX_M5_CONTEXT_PACKAGE_CHARS = 6000;

export async function handleContextPackages({ method, requestId, url, store, ownerId }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const limit = Number(url.searchParams.get("limit") || 20);
  const items =
    typeof store.listContextPackages === "function"
      ? await store.listContextPackages({ ownerId, limit })
      : [];
  return jsonResponse({ ok: true, count: items.length, items, request_id: requestId }, { status: 200, requestId });
}

export async function handleContextPackage({ method, requestId, request, safeAudit, store, memoryCore, ownerId, nowFn }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const targetApp = String(parsed.data.target_app || "chatgpt_app").trim().toLowerCase();
  if (targetApp !== "chatgpt_app" && targetApp !== "gemini_app") {
    return jsonResponse({ ok: false, code: "INVALID_TARGET_APP", request_id: requestId }, { status: 400, requestId });
  }
  const catCheck = validateIncludeCategories(parsed.data.include_categories);
  if (!catCheck.ok) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "M5_CONTEXT_PACKAGE_CATEGORY_DENY",
      decision: "DENY",
      code: catCheck.code
    });
    return jsonResponse({ ok: false, code: catCheck.code, request_id: requestId }, { status: catCheck.status, requestId });
  }

  const taskTitle = String(parsed.data.task_title || "오늘의 작업 이어가기").trim().slice(0, 140);
  const includeGoals = parsed.data.include_goals !== false;
  const includeMemories = parsed.data.include_memories !== false;
  const approved = parsed.data.approved === true;

  let rawMemItems = [];
  let accessTier = "non_sensitive";
  let excludedFields = ["personal", "sensitive_personal", "prohibited", "credentials", "pending_candidates", "revoked_memories"];
  let includedCategories = ["project_dev"];

  if (catCheck.explicit) {
    accessTier = "owner_selected_categories";
    excludedFields = ["credentials", "passwords_accounts_secrets", "prohibited", "pending_candidates", "revoked_memories"];
    includedCategories = catCheck.categories;
    if (includeMemories && catCheck.categories.length > 0) {
      if (typeof memoryCore.listMemories === "function") {
        const listed = await memoryCore.listMemories({
          categories: catCheck.categories,
          excludeOpenConflicts: true,
          excludeStale: true,
          limit: 200
        });
        rawMemItems = Array.isArray(listed?.items) ? listed.items : [];
      } else {
        const memRes = await memoryCore.retrieveContext({
          query: taskTitle,
          maxSensitivity: "sensitive_personal",
          targetSurface: "local_owner",
          topK: 25
        });
        rawMemItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
      }
    }
  } else if (includeMemories) {
    const memRes = await memoryCore.retrieveContext({
      query: taskTitle,
      maxSensitivity: "non_sensitive",
      targetSurface: "external_ai",
      topK: 5
    });
    rawMemItems = Array.isArray(memRes?.items) ? memRes.items : Array.isArray(memRes?.verified_items) ? memRes.verified_items : [];
  }

  const memItems = safeFilterShareableMemories(
    rawMemItems,
    catCheck.explicit ? new Set(catCheck.categories) : null
  ).slice(0, catCheck.explicit ? 40 : 5);

  const activeGoals =
    includeGoals && typeof store.listGoals === "function" ? await store.listGoals({ ownerId, status: "active" }) : [];

  const includedFields = [];
  const lines = [
    `[SONSEO OS · Context Package (${targetApp === "chatgpt_app" ? "ChatGPT 공식 앱" : "Gemini 공식 앱"})]`,
    `- 작업 주제: ${taskTitle}`,
    catCheck.explicit
      ? `- 포함 카테고리: ${includedCategories.map((c) => MEMORY_CATEGORY_LABELS[c] || c).join(", ") || "없음"} (비밀번호·계좌번호·카드번호·API키·미승인·철회 기억 자동 차단)`
      : `- 허용 접근 등급: non_sensitive 전용 (민감·개인·미승인·철회 기억 제외)`
  ];

  if (includeGoals && activeGoals.length > 0) {
    includedFields.push("active_goals");
    lines.push("", "[활성 목표]");
    for (const g of activeGoals.slice(0, 3)) {
      lines.push(`- ${g.title} (중요도: ${g.importance || "normal"})`);
    }
  } else {
    excludedFields.push("active_goals");
  }

  if (includeMemories && memItems.length > 0) {
    includedFields.push(catCheck.explicit ? "owner_selected_memories" : "non_sensitive_memories");
    lines.push("", catCheck.explicit ? "[카테고리별 승인 기억]" : "[승인된 비민감 기억]");
    const grouped = groupMemoriesByCategory(memItems);
    for (const cat of SHAREABLE_LIFE_CATEGORIES) {
      const catList = grouped[cat] || [];
      if (catList.length === 0) continue;
      lines.push(`### ${MEMORY_CATEGORY_LABELS[cat] || cat}`);
      for (const m of catList) {
        lines.push(`- ${m.value}`);
      }
    }
  } else {
    excludedFields.push(catCheck.explicit ? "owner_selected_memories" : "non_sensitive_memories");
  }

  lines.push("", "[요청]", "위 승인된 카테고리별 맥락을 참고해서 작업을 이어서 도와줘. 끝나면 핵심 결정 사항 2~3줄로 요약해 줘.");
  let copyText = lines.join("\n");
  if (copyText.length > MAX_M5_CONTEXT_PACKAGE_CHARS) {
    copyText = `${copyText.slice(0, MAX_M5_CONTEXT_PACKAGE_CHARS - 32)}\n... (최대 길이 제한으로 일부 생략됨)`;
  }

  let savedPkg = null;
  if (approved) {
    const nowIso = new Date(nowFn()).toISOString();
    if (typeof store.saveContextPackage === "function") {
      savedPkg = await store.saveContextPackage({
        ownerId,
        targetApp,
        taskTitle,
        accessTier,
        includedFields,
        excludedFields,
        charCount: copyText.length,
        status: "approved_ready",
        approvedAt: nowIso,
        nowIso
      });
    }
    await safeAudit(store, {
      layer: "WORKER_API",
      requestId,
      action: "M5_CONTEXT_PACKAGE_APPROVED",
      decision: "ALLOW",
      code: targetApp.toUpperCase()
    });
  }

  return jsonResponse(
    {
      ok: true,
      record_id: savedPkg?.id || null,
      status: approved ? "approved_ready" : "preview_only",
      target_app: targetApp,
      task_title: taskTitle,
      access_tier: accessTier,
      included_categories: includedCategories,
      included_fields: includedFields,
      excluded_fields: excludedFields,
      char_count: copyText.length,
      auto_sync_supported: false,
      copy_text: copyText,
      request_id: requestId
    },
    { status: 200, requestId }
  );
}
