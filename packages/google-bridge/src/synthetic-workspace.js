import { createLiveGoogleCalendarTasks } from "./live-google.js";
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
  const today = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  function eventView(event, dateKst = event.dateKst, todayKst = today()) {
    const endDateKst = dateKst === "today" ? todayKst : dateKst;
    const nextDay = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.end) && event.end <= event.start;
    return { ...structuredClone(event), dateKst, lock: null,
      endDateKst: !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.end) ? null
        : nextDay ? new Date(Date.parse(endDateKst) + 86_400_000).toISOString().slice(0, 10) : endDateKst };
  }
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
  const tasks = syntheticTaskMethods(syntheticTasks);

  return {
    async listTodayEvents() {
      return syntheticEvents.map(e => eventView(e));
    },
    async listEventsByDate(dateKst = "today") {
      const target = String(dateKst || "today").trim();
      const matched = syntheticEvents.filter(
        (e) => e.dateKst === target || (target === "today" && e.dateKst === "today")
      );
      // If querying a specific ISO date with no exact custom events, include default synthetic baseline if it's today
      return matched.map(e => eventView(e));
    },
    async listEventsInRange(startDateKst = "today", endDateKst = startDateKst) {
      const start = String(startDateKst || "today").trim();
      const end = String(endDateKst || start).trim();
      const todayKst = today();
      const out = [];
      for (const e of syntheticEvents) {
        const d = e.dateKst === "today" ? todayKst : String(e.dateKst);
        if (d >= start && d <= end) {
          out.push(eventView(e, d, todayKst));
        }
      }
      return out;
    },
    async moveEvent({ eventId, dateKst, start, expected, approvalId }) {
      if (!String(approvalId ?? "").trim()) return { ok: false, code: "APPROVAL_REQUIRED", event: null };
      const event = syntheticEvents.find(e => e.id === eventId);
      if (!event) return { ok: false, code: "EVENT_NOT_FOUND", event: null };
      const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
      const oldDate = event.dateKst === "today" ? today() : event.dateKst;
      if (oldDate !== dateKst || event.start !== start) {
        if (oldDate !== expected.dateKst || event.start !== expected.start) {
          return { ok: false, code: "EVENT_CHANGED", event: eventView(event, oldDate) };
        }
        const end = (minutes(event.end) - minutes(event.start) + minutes(start) + 2880) % 1440;
        event.dateKst = dateKst;
        event.start = start;
        event.end = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
      }
      return { ok: true, code: "EVENT_MOVED", event: eventView(event) };
    },
    ...tasks,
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
    }
  };
}

// Exercise the same model with a local-only Google Tasks transport.
function syntheticTaskMethods(seed) {
  const lists = [{ id: "first", title: "1순위" }];
  const rows = seed.map(t => ({ id: t.id, title: t.title, status: t.status, etag: "1",
    list: t.priority === "high" ? "first" : "@default", due: t.dueDate }));
  const transport = async (url, init) => {
    const { pathname, searchParams: params } = new URL(url);
    const body = init.body ? JSON.parse(init.body) : {};
    if (pathname.endsWith("/users/@me/lists")) {
      if (init.method === "GET") return Response.json({ items: lists });
      const list = { id: generateId("list"), title: body.title };
      lists.push(list);
      return Response.json(list);
    }
    const [list, , id, move] = pathname.split("/lists/")[1].split("/").map(decodeURIComponent);
    const current = rows.filter(r => r.list === list);
    if (init.method === "GET") return Response.json({ items: current });
    const item = current.find(r => r.id === id);
    if (id && !item) return new Response(null, { status: 404 });
    if (init.method === "DELETE") {
      rows.splice(rows.indexOf(item), 1);
      return new Response(null, { status: 204 });
    }
    const updated = new Date().toISOString();
    if (move) {
      const dest = params.get("destinationTasklist");
      if (dest) {
        for (const row of current) if (row === item || row.parent === id) row.list = dest;
      } else {
        rows.splice(rows.indexOf(item), 1);
        const prev = params.get("previous");
        rows.splice(prev ? rows.findIndex(r => r.id === prev) + 1 : 0, 0, item);
        rows.forEach((r, i) => { r.position = String(i).padStart(10, "0"); });
      }
    }
    if (item && init.method === "PUT") {
      for (const key of ["notes", "due", "title", "status"]) if (!(key in body)) delete item[key];
      if (body.deadline && !Object.keys(body.deadline).length) {
        delete item.deadline;
        delete body.deadline;
      }
    }
    if (item) return Response.json(Object.assign(item, body, { updated, etag: String(Number(item.etag) + 1) }));
    const created = { ...body, list, id: generateId("tsk"), parent: params.get("parent"),
      updated, etag: "1", position: String(rows.length).padStart(10, "0") };
    // Without a previous sibling Google puts a new subtask first.
    if (created.parent) {
      rows.unshift(created);
      rows.forEach((r, i) => { r.position = String(i).padStart(10, "0"); });
    } else rows.push(created);
    return Response.json(created);
  };
  const api = createLiveGoogleCalendarTasks({ fetchFn: transport, oauthClient: { getAccessToken: async () => "fixture" } });
  const methods = ["listTaskBoard", "listDoneTasks", "listOpenTasks", "addApprovedTask", "updateTask", "completeTask",
    "archiveTask", "unarchiveTask", "deleteTask", "reopenTask", "reorderTask"];
  return Object.fromEntries(methods.map(name => [name, api[name]]));
}
