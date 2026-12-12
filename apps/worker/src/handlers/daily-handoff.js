import { isoToKstDate } from "@sonseo/core";
import { jsonResponse, readSafeJsonBody } from "../security.js";
import { DATE_KST_REGEX } from "../request-helpers.js";

export async function handleDailyHandoff({ method, requestId, request, nowFn, store, ownerId }) {
  if (method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
  }
  const parsed = await readSafeJsonBody(request);
  if (!parsed.ok) {
    return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
  }
  const decision = String(parsed.data.decision || "").trim().toLowerCase();
  if (decision !== "import" && decision !== "skip") {
    return jsonResponse({ ok: false, code: "INVALID_HANDOFF_DECISION", request_id: requestId }, { status: 400, requestId });
  }
  const nowIso = new Date(nowFn()).toISOString();
  const rawDate = parsed.data.date ? String(parsed.data.date).trim() : "";
  if (rawDate && !DATE_KST_REGEX.test(rawDate)) {
    return jsonResponse({ ok: false, code: "INVALID_DATE_FORMAT", request_id: requestId }, { status: 400, requestId });
  }
  const kstDate = rawDate || isoToKstDate(nowIso);
  const prevReview =
    typeof store.getLatestDailyReviewBefore === "function"
      ? await store.getLatestDailyReviewBefore({ ownerId, beforeKstDate: kstDate })
      : null;
  if (!prevReview || !String(prevReview.next_day_handoff_note || "").trim()) {
    return jsonResponse({ ok: false, code: "HANDOFF_NOTE_NOT_FOUND", request_id: requestId }, { status: 404, requestId });
  }

  const handoffRefId = `handoff:${prevReview.kst_date}`;
  const existingCycle = await store.getDailyCycle({ ownerId, kstDate });

  if (decision === "skip") {
    const savedCycle = await store.upsertDailyCycle({
      ownerId,
      kstDate,
      data: {
        status: existingCycle?.status || "not_started",
        data_freshness: {
          ...(existingCycle?.data_freshness || {}),
          handoff_skipped_ref: handoffRefId
        }
      },
      nowIso
    });
    return jsonResponse(
      { ok: true, decision: "skip", handoff_ref_id: handoffRefId, cycle: savedCycle, request_id: requestId },
      { status: 200, requestId }
    );
  }

  // Idempotent import: repeated clicks across Fold & PC create at most 1 candidate task
  const existingTasks = await store.listDailyCoreTasks({ ownerId, kstDate });
  const already = existingTasks.find((t) => t.source_ref_id === handoffRefId);
  if (already) {
    return jsonResponse(
      { ok: true, decision: "import", reused: true, task: already, core_tasks: existingTasks, request_id: requestId },
      { status: 200, requestId }
    );
  }

  const prefs = await store.getProactivePrefs({ ownerId });
  const cycle =
    existingCycle ||
    (await store.upsertDailyCycle({
      ownerId,
      kstDate,
      data: { status: "not_started" },
      nowIso
    }));
  const title = String(prevReview.next_day_handoff_note).trim().slice(0, 180);
  const savedTask = await store.saveDailyCoreTask({
    ownerId,
    cycleId: cycle.id,
    kstDate,
    task: {
      source_kind: "new_candidate",
      source_ref_id: handoffRefId,
      title,
      selection_reason: `어제(${prevReview.kst_date}) 저녁 리뷰에서 남긴 ‘내일 첫 행동’입니다.`,
      start_time_kst: prefs?.morning_time_kst || "06:30",
      estimated_minutes: 25,
      steps: [
        { text: "작업 자료·화면 열고 범위 확인하기", minutes: 5 },
        { text: `「${title.slice(0, 40)}」 집중 실행`, minutes: 15 },
        { text: "완료 상태 직접 체크하기", minutes: 5 }
      ],
      reduced_fallback: {
        title: `[10분 초경량] ${title.slice(0, 60)}`,
        estimated_minutes: 10,
        steps: [{ text: "10분만 열어서 첫 1단계만 가볍게 확인하기", minutes: 10 }],
        done_criteria: "10분 확인 또는 중단 지점 메모"
      },
      done_criteria: "어제 남긴 첫 행동 완료 확인",
      is_lite_mode: false,
      approval_status: "candidate",
      execution_status: "pending"
    },
    nowIso
  });
  const updatedList = [savedTask, ...existingTasks];
  return jsonResponse(
    { ok: true, decision: "import", reused: false, task: savedTask, core_tasks: updatedList, request_id: requestId },
    { status: 201, requestId }
  );
}
