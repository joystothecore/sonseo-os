/**
 * SONSEO OS — Synthetic Calendar & Tasks Workspace Adapter (M1-M3)
 *
 * 100% synthetic fixtures. Write operations strictly require an explicit one-time
 * approvalId + idempotencyKey (no unapproved automatic writes).
 */

function generateId(prefix) {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return `${prefix}_${globalThis.crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
}

export function createSyntheticCalendarTasks() {
  const syntheticEvents = [
    {
      id: "evt_syn_001",
      dateKst: "today",
      start: "10:00",
      end: "11:00",
      summary: "[합성] Stage 1 M1 테스트 점검",
      category: "work",
      isFocus: true,
      location: null,
      visibility: "default"
    },
    {
      id: "evt_syn_002",
      dateKst: "today",
      start: "14:00",
      end: "14:30",
      summary: "[합성] 가벼운 산책 및 휴식",
      category: "health",
      isFocus: false,
      location: "근처 공원 (합성)",
      visibility: "default"
    }
  ];

  const syntheticTasks = [
    {
      id: "tsk_syn_001",
      title: "[합성] M1 단위 테스트 100% 통과 확인",
      priority: "high",
      status: "needsAction",
      dueDate: "today"
    },
    {
      id: "tsk_syn_002",
      title: "[합성] 저녁 물 1잔 마시기",
      priority: "normal",
      status: "needsAction",
      dueDate: "today"
    }
  ];

  const syntheticGoals = [
    {
      id: "goal_syn_001",
      title: "[합성] AI 의존 없이 작동하는 개인 비서 코어 구축",
      reason: "비용과 외부 장애에 흔들리지 않는 안정적인 일상 지원",
      importance: "high",
      doneCriteria: "모델 차단 상태에서 조회·저장·브리핑 100% 통과"
    }
  ];

  const syntheticPausedTask = {
    id: "pause_syn_001",
    title: "[합성] SONSEO OS M2 검증 보고서 초안 작성",
    lastCheckpoint: "테스트 실행 로그 확인 직전 중단됨",
    firstTinyStep: "터미널을 열고 `npm test` 한 줄만 실행해 결과 확인하기 (약 2분)",
    rewardHint: "5분 첫 행동만 끝내면 따뜻한 음료 한 잔과 10분 휴식!"
  };

  const eventIdemMap = new Map();
  const taskIdemMap = new Map();

  return {
    async listTodayEvents() {
      return structuredClone(syntheticEvents);
    },
    async listEventsByDate(dateKst = "today") {
      const target = String(dateKst || "today").trim();
      const matched = syntheticEvents.filter(
        (e) => e.dateKst === target || (target === "today" && e.dateKst === "today")
      );
      // If querying a specific ISO date with no exact custom events, include default synthetic baseline if it's today
      return structuredClone(matched);
    },
    async listEventsInRange(startDateKst = "today", endDateKst = startDateKst) {
      const start = String(startDateKst || "today").trim();
      const end = String(endDateKst || start).trim();
      const todayKst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const out = [];
      for (const e of syntheticEvents) {
        const d = e.dateKst === "today" ? todayKst : String(e.dateKst);
        if (d >= start && d <= end) {
          out.push({ ...structuredClone(e), dateKst: d });
        }
      }
      return out;
    },
    async listOpenTasks() {
      return structuredClone(syntheticTasks.filter((t) => t.status !== "completed"));
    },
    async listActiveGoals() {
      return structuredClone(syntheticGoals);
    },
    async getPausedTask() {
      return structuredClone(syntheticPausedTask);
    },

    /**
     * Approval-gated synthetic Calendar registration (M2-02).
     * Rejects any write lacking a valid approvalId + idempotencyKey.
     */
    async addApprovedEvent({ summary, dateKst = "today", start = "15:00", end = "16:00", category = "general", location = null, approvalId, idempotencyKey }) {
      if (!approvalId || !String(approvalId).trim()) {
        return { ok: false, code: "APPROVAL_REQUIRED", event: null };
      }
      if (!idempotencyKey || !String(idempotencyKey).trim()) {
        return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED", event: null };
      }
      const key = String(idempotencyKey).trim();
      if (eventIdemMap.has(key)) {
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", event: structuredClone(eventIdemMap.get(key)) };
      }
      const cleanSummary = String(summary ?? "").trim().slice(0, 160);
      if (!cleanSummary) {
        return { ok: false, code: "EMPTY_EVENT_SUMMARY", event: null };
      }
      const created = {
        id: generateId("evt"),
        dateKst: String(dateKst || "today"),
        start: String(start || "15:00"),
        end: String(end || "16:00"),
        summary: cleanSummary,
        category: String(category || "general"),
        isFocus: false,
        location: location ? String(location).slice(0, 120) : null,
        visibility: "default",
        approval_id: String(approvalId)
      };
      syntheticEvents.push(created);
      eventIdemMap.set(key, created);
      return { ok: true, deduplicated: false, code: "EVENT_CREATED", event: structuredClone(created) };
    },

    /**
     * Approval-gated synthetic Tasks registration (M2-02).
     */
    async addApprovedTask({ title, priority = "normal", dueDate = "today", dueTime = null, notes = "", approvalId, idempotencyKey }) {
      if (!approvalId || !String(approvalId).trim()) {
        return { ok: false, code: "APPROVAL_REQUIRED", task: null };
      }
      if (!idempotencyKey || !String(idempotencyKey).trim()) {
        return { ok: false, code: "IDEMPOTENCY_KEY_REQUIRED", task: null };
      }
      const key = String(idempotencyKey).trim();
      if (taskIdemMap.has(key)) {
        return { ok: true, deduplicated: true, code: "IDEMPOTENT_REPLAY", task: structuredClone(taskIdemMap.get(key)) };
      }
      const cleanTitle = String(title ?? "").trim().slice(0, 160);
      if (!cleanTitle) {
        return { ok: false, code: "EMPTY_TASK_TITLE", task: null };
      }
      const created = {
        id: generateId("tsk"),
        title: cleanTitle,
        notes: String(notes ?? "").trim().slice(0, 200),
        priority: priority === "high" ? "high" : "normal",
        status: "needsAction",
        dueDate: String(dueDate || "unscheduled"),
        dueTime: dueTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(dueTime)) ? String(dueTime) : null,
        approval_id: String(approvalId)
      };
      syntheticTasks.push(created);
      taskIdemMap.set(key, created);
      return { ok: true, deduplicated: false, code: "TASK_CREATED", task: structuredClone(created) };
    },

    async updateTask({ taskId, title, dueDate, dueTime, approvalId }) {
      if (!approvalId || !String(approvalId).trim()) {
        return { ok: false, code: "APPROVAL_REQUIRED", task: null };
      }
      const found = syntheticTasks.find((t) => t.id === taskId);
      if (!found) {
        return { ok: false, code: "TASK_NOT_FOUND", task: null };
      }
      const cleanTitle = String(title ?? "").trim().slice(0, 160);
      if (title !== undefined && !cleanTitle) {
        return { ok: false, code: "EMPTY_TASK_TITLE", task: null };
      }
      if (title !== undefined) found.title = cleanTitle;
      if (dueDate !== undefined) found.dueDate = dueDate && dueDate !== "unscheduled" ? String(dueDate) : "unscheduled";
      if (dueTime !== undefined) found.dueTime = dueTime && /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(dueTime)) ? String(dueTime) : null;
      return { ok: true, code: "TASK_UPDATED", task: structuredClone(found) };
    },

    async completeTask({ taskId, approvalId }) {
      if (!approvalId || !String(approvalId).trim()) {
        return { ok: false, code: "APPROVAL_REQUIRED" };
      }
      const found = syntheticTasks.find((t) => t.id === taskId);
      if (!found) {
        return { ok: false, code: "TASK_NOT_FOUND" };
      }
      found.status = "completed";
      return { ok: true, code: "TASK_COMPLETED", task_id: taskId };
    }
  };
}
