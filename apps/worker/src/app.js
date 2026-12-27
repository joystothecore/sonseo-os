/**
 * SONSEO OS — Cloudflare Worker API & Guardrail Hub (M1 + M2)
 *
 * Shared real-time backend for PWA Web App & Telegram Webhook.
 * All owner routes are strictly protected by P0 fail-closed authentication,
 * access-level filtering, and external-send guardrails.
 */

import { buildCorsHeaders, jsonResponse, verifyOwnerRequest } from "./security.js";
import { handleLatestSession, handleSessionById } from "./handlers/sessions.js";
import { handleBriefing } from "./handlers/briefing.js";
import { handleGoals, handleGoalPatch } from "./handlers/goals.js";
import { handleDoneTasks, handlePrioritizedTasks, handleDecomposeTask, handleTasks, handleTaskAction } from "./handlers/tasks.js";
import { handleTimer } from "./handlers/timer.js";
import { handleSchedule, handleScheduleMove } from "./handlers/schedule.js";
import { handleApprovals, handleApprovalAction } from "./handlers/approvals.js";
import { handleMemos, handleMemoEdit, handleMemoPlaces } from "./handlers/memos.js";
import { handleMemoFile, handleMemoPreview, handleMemoUpload } from "./handlers/memo-files.js";
import { handleNowGet, handleNowSeen, handleNowStatePatch, handleNowEventsPost, handleNowEventUndo } from "./handlers/now.js";
import { handleMemorySearch, handleMemoryList, handleMemoryViews } from "./handlers/memory-read.js";
import {
  handleMemoryCandidates,
  handleMemoryImport,
  handleCandidateReview,
  handleMemoryConflicts,
  handleMemoryMutation
} from "./handlers/memory-review.js";
import { handleSharedProfile } from "./handlers/shared-profile.js";
import { handleContextPackages, handleContextPackage } from "./handlers/context-packages.js";
import { handleFeedback } from "./handlers/feedback.js";
import { handleBackupExport, handleBackupVerify } from "./handlers/archive.js";
import { handleReadiness } from "./handlers/readiness.js";
import { handleUsage } from "./handlers/usage.js";
import { handleRecovery, handleRecoveryOutcome, handleRecoverySessions } from "./handlers/recovery.js";
import { handleRecoveryDialogue, handleRecoveryChoice, handleRecoveryFeedback } from "./handlers/recovery-dialogue.js";
import { handleProactivePrefs } from "./handlers/proactive-prefs.js";
import { handleProactiveEvents, handleEventAction } from "./handlers/proactive-events.js";
import { handleCallExtraction, handleEmailExtraction, handleMemoExtraction } from "./handlers/extraction.js";
import { handleDeliveryStatus, handleScheduleSlotAction } from "./handlers/delivery-status.js";
import { handleProactiveCandidates, handleCandidateAction } from "./handlers/proactive-candidates.js";
import { handleAiExternal } from "./handlers/ai-external.js";
import { handleRoutePreview, handleRouterStatus } from "./handlers/ai-routing.js";
import { handleLocalBatch } from "./handlers/local-batch.js";
import { handleDailyToday } from "./handlers/daily-today.js";
import { handleDailyHandoff } from "./handlers/daily-handoff.js";
import { handleMorning } from "./handlers/morning.js";
import { handleSuggest, suggestAiEnabled } from "./handlers/suggest.js";
import { handleCoreTaskDecision, handleCoreTaskStatus, handleDayCondition, handleGoalCheck } from "./handlers/daytime.js";
import { handleEvening, handleEveningReview } from "./handlers/evening.js";
import { handlePatterns } from "./handlers/patterns.js";
import { handleChat } from "./handlers/chat.js";
import { handleTelegramWebhook } from "./handlers/telegram-webhook.js";
import {
  handleNotifications,
  handleTelegramTest,
  handleTelegramBriefing,
  handleDispatch,
  handleNotificationAction
} from "./handlers/notifications.js";
import { createRuntimeService } from "./runtime.js";
import { createAuditService } from "./services/audit.js";
import { faultOf, kindOf, placeOf, routeOf } from "./services/outcome.js";
import { createUsageEventsService } from "./services/usage-events.js";
import { createAiPolicyService } from "./services/ai-policy.js";
import { createAiCloudService } from "./services/ai-cloud.js";
import { createTelegramService } from "./services/telegram.js";
import { createScheduledService } from "./scheduled.js";

function generateRequestId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `req_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `req_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function createWorkerApp(deps = {}) {
  const { nowFn, fetchFn, telegramSender, fallbackStore, getMemoryCore, resolveRuntime } = createRuntimeService({ deps });
  const { safeAudit, wasTold } = createAuditService({ nowFn });
  const { persistLatestUsageEvent } = createUsageEventsService({ nowFn });
  const { evaluateSharedM5Policy } = createAiPolicyService({ nowFn, deps });
  const { executeSharedM5CloudCall } = createAiCloudService({ evaluateSharedM5Policy, persistLatestUsageEvent });
  const { telegramSendPolicy, sendTelegramText, makeNotificationSender } = createTelegramService({ fetchFn, telegramSender });
  const { scheduled } = createScheduledService({ nowFn, telegramSender, resolveRuntime, telegramSendPolicy, makeNotificationSender });

  function attachCors(response, corsHeaders) {
    if (!corsHeaders || Object.keys(corsHeaders).length === 0) return response;
    const merged = new Headers(response.headers);
    for (const [k, v] of Object.entries(corsHeaders)) {
      if (!merged.has(k)) merged.set(k, v);
    }
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
  }

  async function fetch(request, env = {}) {
    const corsHeaders = buildCorsHeaders(request, env);
    const trace = { requestId: generateRequestId(), store: fallbackStore, route: "OTHER /" };
    const res = await handleFetch(request, env, corsHeaders, trace);
    // Handlers answer calmly when Google or the database fails. This is where that leaves a trace.
    const told = wasTold(trace.requestId);
    const code = faultOf(res);
    if (code && !told) {
      await safeAudit(trace.store, {
        layer: "WORKER_RESULT",
        requestId: trace.requestId,
        action: trace.route,
        decision: "FALLBACK",
        code
      });
      wasTold(trace.requestId);
    }
    return attachCors(res, corsHeaders);
  }

  async function handleFetch(request, env, corsHeaders, trace) {
    const { requestId } = trace;
    let store = fallbackStore;
    let method = "UNKNOWN";
    let pathname = "/";

    try {
      const url = new URL(request.url);
      pathname = url.pathname.replace(/\/+$/, "") || "/";
      method = String(request.method || "GET").toUpperCase();
      trace.route = routeOf(method, pathname);

      // Strict-origin CORS preflight
      if (method === "OPTIONS") {
        return new Response(null, { status: 204, headers: { ...corsHeaders, "x-request-id": requestId } });
      }

      const runtime = resolveRuntime(env);
      store = runtime.store;
      trace.store = store;
      const {
        memoryCore,
        usageLimiter,
        aiRouter,
        core,
        externalSendEnabled,
        telegramSendEnabled,
        emergencyKillSwitch
      } = runtime;

      // 1. Minimal non-sensitive health endpoint
      if (pathname === "/health" || pathname === "/api/health") {
        if (method !== "GET") {
          return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
        }
        return jsonResponse(
          {
            ok: true,
            service: "sonseo-os-worker",
            stage: "STAGE_1_M4",
            env: String(env.APP_ENV || "development"),
            storage: store.backend,
            memoryBackend: memoryCore.backend || "synthetic_memory_core",
            workspaceBackend: runtime.calendarTasks?.backend || "synthetic_workspace",
            guardrails: {
              authEnforced: true,
              externalSendEnabled,
              telegramSendEnabled,
              emergencyKillSwitch,
              freeGeminiPiiBlocked: true
            },
            aiProvider: String(env.AI_PROVIDER || "deterministic"),
            aiDailyLimit: Number(env.AI_DAILY_LIMIT ?? 100),
            request_id: requestId
          },
          { status: 200, requestId }
        );
      }

      // 2. Telegram Webhook (P0: pre-body secret check + owner chat_id + update_id deduplication)
      if (pathname === "/webhook/telegram") {
        return await handleTelegramWebhook({ method, requestId, request, env, safeAudit, store, nowFn, core });
      }

      // 3. P0 Owner Authentication Gate for all operational API routes
      const auth = await verifyOwnerRequest(request, env, { now: nowFn, fetchFn });
      if (!auth.ok) {
        await safeAudit(store, {
          layer: "WORKER_SECURITY",
          requestId,
          action: trace.route,
          decision: "DENY",
          code: auth.code
        });
        return jsonResponse({ ok: false, code: auth.code, request_id: requestId }, { status: auth.status, requestId });
      }

      const ownerId = auth.ownerId;

      // 4. Chat endpoint: POST /chat or /api/chat (M2-01 multi-turn context + M2-05/06/07)
      if (pathname === "/chat" || pathname === "/api/chat") {
        return await handleChat({ method, requestId, request, externalSendEnabled, env, safeAudit, store, deps, nowFn, ownerId, memoryCore, core, persistLatestUsageEvent, usageLimiter });
      }

      // 5. Session history lookup: GET /sessions/latest & GET /sessions/:id
      if (pathname === "/sessions/latest" || pathname === "/api/sessions/latest") {
        return await handleLatestSession({ method, requestId, url, store, ownerId });
      }

      const sessionMatch = pathname.match(/^\/(?:api\/)?sessions\/([A-Za-z0-9_-]{3,80})$/);
      if (sessionMatch) {
        return await handleSessionById({ method, requestId, sessionMatch, store, ownerId });
      }

      // 6. Deterministic Morning Briefing (M3-02 date-aware), Schedule, Tasks
      if (pathname === "/briefing" || pathname === "/api/briefing") {
        return await handleBriefing({ method, requestId, url, core, ownerId });
      }

      // 6b. M3-01 Goals CRUD: GET/POST /api/goals, PATCH /api/goals/:id
      if (pathname === "/goals" || pathname === "/api/goals") {
        return await handleGoals({ method, url, core, ownerId, requestId, request });
      }

      const goalPatchMatch = pathname.match(/^\/(?:api\/)?goals\/([^/]+)$/);
      if (goalPatchMatch) {
        return await handleGoalPatch({ method, requestId, goalPatchMatch, request, core, ownerId });
      }

      // 6c. M3-03 Task Prioritization, 5-Min Decomposition & Interruption Recovery
      if (pathname === "/tasks/prioritized" || pathname === "/api/tasks/prioritized") {
        return await handlePrioritizedTasks({ method, requestId, core, ownerId });
      }

      if (pathname === "/tasks/decompose" || pathname === "/api/tasks/decompose") {
        return await handleDecomposeTask({ method, requestId, request, core });
      }

      if (pathname === "/recovery" || pathname === "/api/recovery") {
        return await handleRecovery({ method, core, ownerId, requestId, request });
      }

      const recoveryOutcomeMatch = pathname.match(/^\/(?:api\/)?recovery\/([^/]+)\/outcome$/);
      if (recoveryOutcomeMatch) {
        return await handleRecoveryOutcome({ method, requestId, recoveryOutcomeMatch, request, core, ownerId });
      }

      // 6b-2. M3-09/M3-10 Recovery Dialogue Sessions: GET /api/recovery/sessions
      if (pathname === "/recovery/sessions" || pathname === "/api/recovery/sessions") {
        return await handleRecoverySessions({ method, requestId, url, store, ownerId });
      }

      // 6b-3. M3-09/M3-10 Memory-Grounded Recovery Dialogue & ₩0 Deterministic Fallback: POST /api/recovery/dialogue
      if (pathname === "/recovery/dialogue" || pathname === "/api/recovery/dialogue") {
        return await handleRecoveryDialogue({ method, requestId, request, nowFn, safeAudit, store, ownerId, memoryCore, env, aiRouter, persistLatestUsageEvent, usageLimiter });
      }

      // 6b-4. M3-10 Record User Autonomous Choice: POST /api/recovery/sessions/:id/choose
      const recoverySessionChooseMatch = pathname.match(/^\/(?:api\/)?recovery\/sessions\/([^/]+)\/choose$/);
      if (recoverySessionChooseMatch) {
        return await handleRecoveryChoice({ method, requestId, recoverySessionChooseMatch, request, nowFn, store, ownerId, core });
      }

      // 6b-5. M3-10 Optional Feedback & Pending Candidate Handoff: POST /api/recovery/sessions/:id/feedback
      const recoverySessionFeedbackMatch = pathname.match(/^\/(?:api\/)?recovery\/sessions\/([^/]+)\/feedback$/);
      if (recoverySessionFeedbackMatch) {
        return await handleRecoveryFeedback({ method, requestId, recoverySessionFeedbackMatch, request, nowFn, store, ownerId, memoryCore });
      }

      // 6b-6. Stage 2 S2-M1 Proactive Prefs: GET/PATCH /api/proactive/prefs
      if (pathname === "/proactive/prefs" || pathname === "/api/proactive/prefs") {
        return await handleProactivePrefs({ method, store, ownerId, requestId, request, nowFn });
      }

      // 6b-7. Stage 2 S2-M1 Daily Life Cycle Read: GET /api/daily/today
      if (pathname === "/daily/today" || pathname === "/api/daily/today") {
        return await handleDailyToday({ method, requestId, url, nowFn, store, ownerId });
      }

      // Feature A: POST /api/daily/handoff/decision (import yesterday's '내일 첫 행동' as today's Core Task candidate or skip)
      if (pathname === "/daily/handoff/decision" || pathname === "/api/daily/handoff/decision") {
        return await handleDailyHandoff({ method, requestId, request, nowFn, store, ownerId });
      }

      // 6b-8. Stage 2 S2-M1 Morning Start & Core Task Proposal: POST /api/daily/morning/start
      if (pathname === "/daily/morning/start" || pathname === "/api/daily/morning/start") {
        return await handleMorning({ method, requestId, request, nowFn, store, ownerId, runtime, memoryCore, executeSharedM5CloudCall, env });
      }

      // Something to do when the day is empty, asked for by a button: POST /api/suggest
      if (pathname === "/suggest" || pathname === "/api/suggest") {
        // Its own switch opens this one button while the rest of the outside AI stays closed.
        const open = suggestAiEnabled(env) ? { ...env, EXTERNAL_SEND_ENABLED: "true" } : env;
        return await handleSuggest({ method, requestId, request, nowFn, env: open, store, ownerId, runtime: resolveRuntime(open), executeSharedM5CloudCall });
      }

      // 6b-9. Stage 2 S2-M1 Core Task Decision (approve / reduce / defer / reject): POST /api/daily/core-task/:id/decision
      const coreTaskDecisionMatch = pathname.match(/^\/(?:api\/)?daily\/core-task\/([^/]+)\/decision$/);
      if (coreTaskDecisionMatch) {
        return await handleCoreTaskDecision({ method, requestId, coreTaskDecisionMatch, request, nowFn, store, ownerId });
      }

      // 6b-10. Stage 2 S2-M2 User-Confirmed Core Task Execution Status: POST /api/daily/core-task/:id/status
      const coreTaskStatusMatch = pathname.match(/^\/(?:api\/)?daily\/core-task\/([^/]+)\/status$/);
      if (coreTaskStatusMatch) {
        return await handleCoreTaskStatus({ method, requestId, coreTaskStatusMatch, request, nowFn, store, ownerId });
      }

      // 6b-11. Stage 2 S2-M2 Adaptive Day Condition Update (Option A): POST /api/daily/condition
      if (pathname === "/daily/condition" || pathname === "/api/daily/condition") {
        return await handleDayCondition({ method, requestId, request, nowFn, store, ownerId });
      }

      // 6b-12. Stage 2 S2-M2 Goal Compass Non-Judgmental Drift Check: POST /api/daily/goal-check
      if (pathname === "/daily/goal-check" || pathname === "/api/daily/goal-check") {
        return await handleGoalCheck({ method, requestId, request, store, ownerId, nowFn });
      }

      // 6b-13. Stage 2 S2-M3 Evening Review Read: GET /api/daily/evening
      if (pathname === "/daily/evening" || pathname === "/api/daily/evening") {
        return await handleEvening({ method, requestId, url, nowFn, store, ownerId, runtime });
      }

      // 6b-14. Stage 2 S2-M3 Evening Review Save / Skip / Goodnight: POST /api/daily/evening/review
      if (pathname === "/daily/evening/review" || pathname === "/api/daily/evening/review") {
        return await handleEveningReview({ method, requestId, request, nowFn, store, ownerId, memoryCore, executeSharedM5CloudCall, runtime, env });
      }

      // 6c. Micro-Start Timer History (for lifestyle feedback): GET/POST /api/timer/history
      if (pathname === "/timer/history" || pathname === "/api/timer/history") {
        return await handleTimer({ method, url, store, ownerId, requestId, request, nowFn });
      }

      if (pathname === "/now" || pathname === "/api/now") {
        return await handleNowGet({ method, requestId, url, nowFn, store, ownerId });
      }

      if (pathname === "/now/state" || pathname === "/api/now/state") {
        return await handleNowStatePatch({ method, requestId, request, nowFn, store, ownerId });
      }

      if (pathname === "/now/seen" || pathname === "/api/now/seen") {
        return await handleNowSeen({ method, requestId, request, nowFn, store, ownerId });
      }

      if (pathname === "/now/events" || pathname === "/api/now/events") {
        return await handleNowEventsPost({ method, requestId, request, nowFn, store, ownerId });
      }

      const nowUndoMatch = pathname.match(/^\/(?:api\/)?now\/events\/([^/]+)\/undo$/);
      if (nowUndoMatch) {
        return await handleNowEventUndo({ method, requestId, match: nowUndoMatch, nowFn, store, ownerId });
      }

      if (pathname === "/schedule" || pathname === "/api/schedule") {
        return await handleSchedule({ method, requestId, url, nowFn, runtime });
      }

      const eventMoveMatch = pathname.match(/^\/(?:api\/)?schedule\/([^/]+)\/move$/);
      if (eventMoveMatch) {
        return await handleScheduleMove({ method, requestId, match: eventMoveMatch, request, runtime, safeAudit, store });
      }

      if (pathname === "/tasks/done" || pathname === "/api/tasks/done") {
        return await handleDoneTasks({ method, requestId, url, runtime });
      }

      if (pathname === "/tasks" || pathname === "/api/tasks") {
        return await handleTasks({ method, runtime, requestId, request, safeAudit, store });
      }

      const taskActionMatch = pathname.match(/^\/(?:api\/)?tasks\/([^/]+)\/(complete|update|archive|unarchive|reopen|reorder|delete)$/);
      if (taskActionMatch) {
        return await handleTaskAction({ method, requestId, taskActionMatch, request, runtime, safeAudit, store });
      }

      // 7. M2-02 Approval Cards: GET/POST /approvals, POST /approvals/:id/approve|reject
      if (pathname === "/approvals" || pathname === "/api/approvals") {
        return await handleApprovals({ method, url, core, ownerId, requestId, request });
      }

      const approvalActionMatch = pathname.match(/^\/(?:api\/)?approvals\/([^/]+)\/(approve|reject|cancel)$/);
      if (approvalActionMatch) {
        return await handleApprovalAction({ method, requestId, approvalActionMatch, core, ownerId, safeAudit, store });
      }

      // 8. M2-04 Notifications: GET/POST /notifications, dispatch, snooze, cancel
      if (pathname === "/notifications" || pathname === "/api/notifications") {
        return await handleNotifications({ method, url, core, ownerId, requestId, request });
      }

      if (pathname === "/notifications/telegram/test" || pathname === "/api/notifications/telegram/test") {
        return await handleTelegramTest({ method, requestId, sendTelegramText, env });
      }

      if (pathname === "/notifications/telegram/briefing" || pathname === "/api/notifications/telegram/briefing") {
        return await handleTelegramBriefing({ method, requestId, telegramSendPolicy, env, sendTelegramText });
      }

      if (pathname === "/notifications/dispatch" || pathname === "/api/notifications/dispatch") {
        return await handleDispatch({ method, requestId, telegramSendPolicy, env, telegramSender, makeNotificationSender, core, ownerId });
      }

      const notifActionMatch = pathname.match(/^\/(?:api\/)?notifications\/([^/]+)\/(snooze|cancel|acknowledge)$/);
      if (notifActionMatch) {
        return await handleNotificationAction({ method, requestId, notifActionMatch, request, core, ownerId });
      }

      // 9. Deterministic Memos: GET/POST /memos or /api/memos
      if (pathname === "/memos" || pathname === "/api/memos") {
        return await handleMemos({ method, url, core, ownerId, requestId, request });
      }

      if (pathname === "/memos/places" || pathname === "/api/memos/places") {
        return await handleMemoPlaces({ method, request, requestId, ownerId, store });
      }

      // 9b. What a memo holds besides text: files in the owner's Drive, and what a link shows
      if (pathname === "/memos/files" || pathname === "/api/memos/files") {
        return await handleMemoUpload({ method, request, url, requestId, drive: runtime.drive });
      }

      if (pathname === "/memos/preview" || pathname === "/api/memos/preview") {
        return await handleMemoPreview({ method, url, requestId, fetchFn, emergencyKillSwitch });
      }

      const memoFile = pathname.match(/^\/(?:api\/)?memos\/files\/([A-Za-z0-9_-]{10,120})$/);
      if (memoFile) {
        return await handleMemoFile({ method, url, requestId, drive: runtime.drive, fileId: memoFile[1] });
      }

      const memoEdit = pathname.match(/^\/(?:api\/)?memos\/(memo_[A-Za-z0-9_-]{3,80})(\/restore)?$/);
      if (memoEdit) {
        return await handleMemoEdit({ method, request, requestId, ownerId, store, nowFn, memoId: memoEdit[1], restore: Boolean(memoEdit[2]) });
      }

      // 10. Synthetic Memory Core Search (M2-05 + M2-07 P0 access-level enforcement & failure fallback)
      if (pathname === "/memory/search" || pathname === "/api/memory/search") {
        return await handleMemorySearch({ method, requestId, url, safeAudit, store, core });
      }

      // 10b. Owner Memory Browse by Category: GET /api/memory/list
      if (pathname === "/memory/list" || pathname === "/api/memory/list") {
        return await handleMemoryList({ method, requestId, url, safeAudit, store, memoryCore, core });
      }

      // 10c. M3-08 Purpose-Based Memory Cross-Views (10 views, single-source, ₩0): GET /api/memory/views
      if (pathname === "/memory/views" || pathname === "/api/memory/views") {
        return await handleMemoryViews({ method, requestId, url, memoryCore, store, ownerId });
      }

      // 11. Synthetic Memory Core Candidate Create: GET/POST /memory/candidates
      if (pathname === "/memory/candidates" || pathname === "/api/memory/candidates") {
        return await handleMemoryCandidates({ method, memoryCore, requestId, request, core });
      }

      // 11b. M3-04 & M3-05 Selective Memory Import: POST /api/memory/import
      if (pathname === "/memory/import" || pathname === "/api/memory/import") {
        return await handleMemoryImport({ method, requestId, request, memoryCore });
      }

      // 11c. M3-06 Candidate Review & Conflict Resolution: POST /api/memory/candidates/:id/review
      const candReviewMatch = pathname.match(/^\/(?:api\/)?memory\/candidates\/([^/]+)\/review$/);
      if (candReviewMatch) {
        return await handleCandidateReview({ method, requestId, candReviewMatch, request, memoryCore });
      }

      // 11d. M3-06 List Open Conflicts: GET /api/memory/conflicts
      if (pathname === "/memory/conflicts" || pathname === "/api/memory/conflicts") {
        return await handleMemoryConflicts({ method, requestId, url, memoryCore });
      }

      // 11e. M3-07 Approval-Gated Memory Correction & Revocation: POST /api/memory/:id/correct|revoke
      const memMutateMatch = pathname.match(/^\/(?:api\/)?memory\/([^/]+)\/(correct|revoke)$/);
      if (memMutateMatch) {
        return await handleMemoryMutation({ method, requestId, memMutateMatch, request, memoryCore });
      }

      // 11f. M5-01 ~ M5-05 Official AI App Context Sharing (owner-selected life categories or non_sensitive default; secrets/credentials always hard-blocked)
      if (pathname === "/m5/shared-profile" || pathname === "/api/m5/shared-profile") {
        return await handleSharedProfile({ method, store, ownerId, requestId, request, safeAudit, nowFn, memoryCore });
      }

      if (pathname === "/m5/context-packages" || pathname === "/api/m5/context-packages") {
        return await handleContextPackages({ method, requestId, url, store, ownerId });
      }

      if (pathname === "/m5/context-package" || pathname === "/api/m5/context-package") {
        return await handleContextPackage({ method, requestId, request, safeAudit, store, memoryCore, ownerId, nowFn });
      }

      if (pathname === "/m5/feedback" || pathname === "/api/m5/feedback") {
        return await handleFeedback({ method, requestId, request, core, safeAudit, store });
      }

      // 11g. M6-04 Operational Backup Export / Integrity Verify
      if (pathname === "/backup/export" || pathname === "/api/backup/export") {
        return await handleBackupExport({ env, method, requestId, nowFn, store, ownerId, safeAudit });
      }

      if (pathname === "/backup/verify" || pathname === "/api/backup/verify") {
        return await handleBackupVerify({ method, requestId, request });
      }

      // 12. Usage Snapshot & M4-08 P0 Live-Data Readiness Check (no secrets/IDs exposed)
      if (pathname === "/m4/readiness" || pathname === "/api/m4/readiness") {
        return await handleReadiness({ method, requestId, corsHeaders, env, externalSendEnabled, telegramSendEnabled, emergencyKillSwitch });
      }

      if (pathname === "/usage" || pathname === "/api/usage") {
        return await handleUsage({ method, requestId, usageLimiter, nowFn });
      }

      // 13. Explicit External Send Policy Check & Controlled Bridge Endpoint: POST /api/ai/external
      if (pathname === "/api/ai/external") {
        return await handleAiExternal({ method, requestId, request, safeAudit, store, env, aiRouter, persistLatestUsageEvent, usageLimiter });
      }

      // =========================================================================
      // Stage 2 S2-M4: Proactive Event Control & Call/Email Candidate Extraction
      // =========================================================================

      // S2-M4-01 & S2-M4-02: GET/POST /api/proactive/events
      if (pathname === "/proactive/events" || pathname === "/api/proactive/events") {
        return await handleProactiveEvents({ nowFn, store, ownerId, method, url, requestId, request, safeAudit });
      }

      // S2-M4-02: POST /api/proactive/events/:id/action (snooze | dismiss | feedback)
      const pevActionMatch = pathname.match(/^\/(?:api\/)?proactive\/events\/([^/]+)\/action$/);
      if (pevActionMatch) {
        return await handleEventAction({ method, requestId, pevActionMatch, request, store, ownerId, nowFn });
      }

      // S2-M4-03: POST /api/proactive/extract/call (P0: source_access_approved required, zero external AI)
      if (pathname === "/proactive/extract/call" || pathname === "/api/proactive/extract/call") {
        return await handleCallExtraction({ method, requestId, request, nowFn, safeAudit, store, ownerId });
      }

      // POST /api/proactive/extract/memo (the same checks, for the text on the memo tab)
      if (pathname === "/proactive/extract/memo" || pathname === "/api/proactive/extract/memo") {
        return await handleMemoExtraction({ method, requestId, request, nowFn, safeAudit, store, ownerId });
      }

      // S2-M4-04: POST /api/proactive/extract/email (P0: email scope opt-in + source_access_approved, zero external AI)
      if (pathname === "/proactive/extract/email" || pathname === "/api/proactive/extract/email") {
        return await handleEmailExtraction({ method, requestId, request, nowFn, store, ownerId, safeAudit });
      }

      // Feature C: GET /api/proactive/delivery-status (sanitized scheduled delivery diagnostics, zero personal body text)
      if (pathname === "/proactive/delivery-status" || pathname === "/api/proactive/delivery-status") {
        return await handleDeliveryStatus({ method, requestId, store, ownerId, nowFn });
      }

      // Item 1 & Feature C: POST /api/proactive/schedule-slot/action (snooze or dismiss today's scheduled morning/evening slot)
      if (pathname === "/proactive/schedule-slot/action" || pathname === "/api/proactive/schedule-slot/action") {
        return await handleScheduleSlotAction({ method, requestId, request, nowFn, store, ownerId });
      }

      // S2-M4-03/04: GET /api/proactive/candidates
      if (pathname === "/proactive/candidates" || pathname === "/api/proactive/candidates") {
        return await handleProactiveCandidates({ method, requestId, url, nowFn, store, ownerId });
      }

      // S2-M4-03/04 & Feature B: POST /api/proactive/candidates/:id/review (inline edit + approve -> 1-time approval card)
      const pcndReviewMatch = pathname.match(/^\/(?:api\/)?proactive\/candidates\/([^/]+)\/review$/);
      if (pcndReviewMatch) {
        return await handleCandidateAction({ method, requestId, pcndReviewMatch, request, nowFn, store, ownerId, core, safeAudit });
      }

      // =========================================================================
      // Stage 2 S2-M5: Deterministic AI Router Policy, Combined Budget & Local Guard
      // =========================================================================

      // S2-M5-01 & S2-M5-02: POST /api/ai/route-preview (shares exact M5 policy with live calls; zero budget deduction)
      if (pathname === "/ai/route-preview" || pathname === "/api/ai/route-preview") {
        return await handleRoutePreview({ method, requestId, request, evaluateSharedM5Policy, runtime, env, ownerId, store });
      }

      // S2-M5-02 & S2-M5-03: GET /api/ai/router/status
      if (pathname === "/ai/router/status" || pathname === "/api/ai/router/status") {
        return await handleRouterStatus({ method, requestId, nowFn, env, store, ownerId, usageLimiter });
      }

      // S2-OPT-01: GET /api/daily/patterns?period=weekly|monthly (read-only approved-data pattern summary)
      if (pathname === "/daily/patterns" || pathname === "/api/daily/patterns") {
        return await handlePatterns({ method, requestId, url, nowFn, store, ownerId, getMemoryCore, env });
      }

      // S2-OPT-02: POST /api/ai/local-batch (optional PC local AI batch assistant, loopback-only, ₩0 fallback)
      if (pathname === "/ai/local-batch" || pathname === "/api/ai/local-batch") {
        return await handleLocalBatch({ method, requestId, request, nowFn, deps, store, ownerId });
      }

      return jsonResponse({ ok: false, code: "NOT_FOUND", request_id: requestId }, { status: 404, requestId });
    } catch (err) {
      // Never leak stack traces, env values, or raw SQL errors to clients.
      const kind = kindOf(err);
      console.error("INTERNAL_FAIL_CLOSED", requestId, trace.route, kind, placeOf(err));
      await safeAudit(store, {
        layer: "WORKER_FAIL_CLOSED",
        requestId,
        action: trace.route,
        decision: "DENY",
        code: kind
      });
      return jsonResponse(
        {
          ok: false,
          code: "INTERNAL_FAIL_CLOSED",
          message: "Unexpected error handled safely.",
          request_id: requestId
        },
        { status: 500, requestId }
      );
    }
  }

  return { fetch, scheduled, getMemoryCore, store: fallbackStore };
}
