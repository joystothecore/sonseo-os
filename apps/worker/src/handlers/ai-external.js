import { hasSecretContent } from "@sonseo/google-bridge";
import { evaluateExternalSendPolicy, jsonResponse, readSafeJsonBody } from "../security.js";
import { validateSensitivityAndSurface } from "../request-helpers.js";

export async function handleAiExternal({ method, requestId, request, safeAudit, store, env, aiRouter, persistLatestUsageEvent, usageLimiter }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }

  // M2-07 P0: Reject any request attempting to send personal/sensitive_personal memory externally
  if (parsed.data.max_sensitivity !== undefined) {
    const extSensCheck = validateSensitivityAndSurface(parsed.data.max_sensitivity, "external_ai");
    if (!extSensCheck.ok) {
      await safeAudit(store, {
        layer: "WORKER_SECURITY",
        requestId,
        action: "EXTERNAL_AI_SENSITIVITY_GATE",
        decision: "DENY",
        code: extSensCheck.code
      });
      return jsonResponse(
        { ok: false, code: extSensCheck.code, model_called: false, request_id: requestId },
        { status: extSensCheck.status, requestId }
      );
    }
  }

  const provider = String(parsed.data.provider ?? "siwc_bridge").trim().toLowerCase();
  const policy = evaluateExternalSendPolicy(env, { provider });
  if (!policy.allowed) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "EXTERNAL_AI_SEND",
      decision: "DENY",
      code: policy.code
    });
    return jsonResponse(
      { ok: false, code: policy.code, message: policy.message, model_called: false, request_id: requestId },
      { status: policy.status, requestId }
    );
  }

  const rawExtPrompt = String(parsed.data.prompt ?? "");
  if (hasSecretContent(rawExtPrompt)) {
    await safeAudit(store, {
      layer: "WORKER_SECURITY",
      requestId,
      action: "EXTERNAL_AI_SECRET_BLOCKED",
      decision: "DENY",
      code: "SECRET_CONTENT_BLOCKED"
    });
    return jsonResponse(
      { ok: false, code: "SECRET_CONTENT_BLOCKED", model_called: false, request_id: requestId },
      { status: 400, requestId }
    );
  }

  const aiRes = await aiRouter.generate({
    provider,
    prompt: rawExtPrompt,
    kind: "external_controlled"
  });
  await persistLatestUsageEvent(store, usageLimiter);
  await safeAudit(store, {
    layer: "WORKER_API",
    requestId,
    action: "EXTERNAL_AI_SEND",
    decision: aiRes.ok ? "ALLOW" : "DENY",
    code: aiRes.code
  });
  return jsonResponse(
    {
      ok: aiRes.ok,
      code: aiRes.code,
      provider: aiRes.provider,
      model_called: aiRes.modelCalled,
      text: aiRes.text,
      request_id: requestId
    },
    { status: aiRes.ok ? 200 : 429, requestId }
  );
}
