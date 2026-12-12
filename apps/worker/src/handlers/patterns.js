import { buildLongTermPatternSummary } from "@sonseo/core";
import { jsonResponse } from "../security.js";

export async function handlePatterns({ method, requestId, url, nowFn, store, ownerId, getMemoryCore, env }) {
  if (method !== "GET") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const rawPeriod = String(url.searchParams.get("period") || "weekly").trim().toLowerCase();
  if (rawPeriod !== "weekly" && rawPeriod !== "monthly") {
    return jsonResponse({ ok: false, code: "INVALID_PATTERN_PERIOD", request_id: requestId }, { status: 400, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const limit = rawPeriod === "monthly" ? 30 : 7;
  const [cycles, reviews, goals] = await Promise.all([
    typeof store.listRecentDailyCycles === "function" ? store.listRecentDailyCycles({ ownerId, limit }) : [],
    typeof store.listRecentDailyReviews === "function" ? store.listRecentDailyReviews({ ownerId, limit }) : [],
    typeof store.listGoals === "function" ? store.listGoals({ ownerId }) : []
  ]);
  let approvedMemories = [];
  try {
    const mc = await getMemoryCore(env);
    if (typeof mc?.listMemories === "function") {
      const mRes = await mc.listMemories({ category: "all", maxItems: 50 });
      approvedMemories = Array.isArray(mRes?.items) ? mRes.items : [];
    }
  } catch {
    approvedMemories = [];
  }
  const pattern = buildLongTermPatternSummary({
    period: rawPeriod,
    cycles,
    reviews,
    goals,
    approvedMemories,
    nowIso
  });
  return jsonResponse({ ok: true, pattern, request_id: requestId }, { status: 200, requestId });
}
