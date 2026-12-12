import { buildMinimalRouterLog, isoToKstDate, runLocalAiBatchAssistant } from "@sonseo/core";
import { sha256Hex } from "@sonseo/google-bridge";
import { jsonResponse, readSafeJsonBody } from "../security.js";

export async function handleLocalBatch({ method, requestId, request, nowFn, deps, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const kstMonth = isoToKstDate(nowIso).slice(0, 7);
  const batchResult = await runLocalAiBatchAssistant({
    jobs: parsed.data.jobs,
    localNode: parsed.data.local_node || { enabled: false, online: false },
    localExecutor: typeof deps.localBatchExecutor === "function" ? deps.localBatchExecutor : null,
    nowIso
  });
  if (!batchResult.ok) {
    return jsonResponse({ ...batchResult, request_id: requestId }, { status: 400, requestId });
  }
  const inputHash = (await sha256Hex(`local_batch:${batchResult.summary.total}:${nowIso}`)).slice(0, 12);
  const logEntry = buildMinimalRouterLog({
    decision: {
      route: batchResult.summary.local_executed > 0 ? "local_ai_helper" : "deterministic_code",
      provider: batchResult.summary.local_executed > 0 ? "local_pc_node" : "none",
      task_type: "local_batch_helper",
      reason_code: batchResult.local_node_status,
      estimated_cost_cents: 0
    },
    inputHash12: inputHash,
    nowIso
  });
  await store.recordAiRouterLog({ ownerId, kstMonth, logEntry });
  return jsonResponse({ ...batchResult, minimal_log: logEntry, request_id: requestId }, { status: 200, requestId });
}
