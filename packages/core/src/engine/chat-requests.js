// Requests made in the conversation: approvals, new events and tasks, and notifications.
export function makeChatRequests({
  approveCard, cancelNotification, createApprovalCard, listNotifications, rejectCard, scheduleNotification,
  snoozeNotification
}) {
  // The answer, or null when the message asks for something else.
  return async function answerRequest({ ownerId, channel, classified }) {
    const { intent } = classified;

    // M2-02: Approval confirmation / rejection via chat or Telegram callback
    if (intent === "approval_confirm") {
      const approved = await approveCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: approved.ok,
        code: approved.code,
        intent,
        reply: approved.ok
          ? `[승인 반영 완료 · AI 미호출] 요청(${classified.approvalId})이 안전하게 등록되었습니다.`
          : `[승인 처리 불가] ${approved.code}`,
        data: approved,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "approval_reject") {
      const rejected = await rejectCard({ ownerId, approvalId: classified.approvalId });
      return {
        ok: rejected.ok,
        code: rejected.code,
        intent,
        reply: rejected.ok
          ? `[승인 취소 완료 · AI 미호출] 요청(${classified.approvalId})이 취소되어 등록되지 않았습니다.`
          : `[취소 처리 불가] ${rejected.code}`,
        data: rejected,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-02: Natural schedule/task creation creates a 1-time approval card (NEVER auto-writes!)
    if (intent === "schedule_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "calendar_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[일정 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.summary}\n- 일시: ${appr.payload.dateKst} ${appr.payload.start}~${appr.payload.end}\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[일정 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "task_create_candidate") {
      const card = await createApprovalCard({
        ownerId,
        actionType: "task_create",
        payload: classified.extracted
      });
      const appr = card.approval;
      return {
        ok: card.ok,
        code: card.code,
        intent,
        reply: card.ok
          ? `[할 일 등록 승인 대기 카드 생성 · AI 미호출]\n- 내용: ${appr.payload.title}\n- 마감: ${appr.payload.dueDate} (${appr.payload.priority})\n- 승인 ID: ${appr.id} (10분 만료 · "승인" 또는 "취소"로 확정)`
          : `[할 일 승인 카드 생성 실패] ${card.code}`,
        data: { approval: appr, deduplicated: card.deduplicated },
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    // M2-04: Notifications via chat
    if (intent === "notification_create") {
      const scheduled = await scheduleNotification({
        ownerId,
        title: classified.extracted.title,
        body: classified.extracted.body,
        scheduledAtIso: classified.extracted.scheduledAtIso,
        channel: channel === "telegram" ? "telegram" : "telegram"
      });
      return {
        ok: scheduled.ok,
        code: scheduled.code,
        intent,
        reply: scheduled.ok
          ? `[알림 예약 완료 · AI 미호출] "${scheduled.notification.title}" (${classified.extracted.delayMinutes}분 뒤, ID: ${scheduled.notification.id})`
          : `[알림 예약 실패] ${scheduled.code}`,
        data: scheduled,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_list") {
      const list = await listNotifications({ ownerId });
      const lines =
        list.items.map((n) => `- [${n.status}] ${n.title} (${n.scheduled_at}, ID: ${n.id})`).join("\n") ||
        "- 예약된 알림이 없습니다.";
      return {
        ok: true,
        code: "NOTIFICATION_LIST_OK",
        intent,
        reply: `[알림 목록 ${list.count}건 · AI 미호출]\n${lines}`,
        data: list,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_cancel") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "취소할 예약 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await cancelNotification({ ownerId, notificationId: targetId });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok ? `[알림 해제 완료 · AI 미호출] (${targetId})` : `[알림 해제 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    if (intent === "notification_snooze") {
      let targetId = classified.notificationId;
      if (!targetId) {
        const open = (await listNotifications({ ownerId, status: "active" })).items.filter(
          (n) => (n.delivery_state ?? "pending") === "pending"
        );
        targetId = open[0]?.id || null;
      }
      if (!targetId) {
        return {
          ok: false,
          code: "NOTIFICATION_NOT_FOUND",
          intent,
          reply: "연기할 알림이 없습니다.",
          aiCalled: false,
          aiProvider: "deterministic",
          degraded: false
        };
      }
      const res = await snoozeNotification({ ownerId, notificationId: targetId, minutes: classified.minutes });
      return {
        ok: res.ok,
        code: res.code,
        intent,
        reply: res.ok
          ? `[알림 ${classified.minutes}분 연기 완료 · AI 미호출] (${targetId})`
          : `[알림 연기 실패] ${res.code}`,
        data: res,
        aiCalled: false,
        aiProvider: "deterministic",
        degraded: false
      };
    }

    return null;
  };
}
