/**
 * SONSEO OS — Synthetic Calendar & Tasks Read-Only Fixtures (M1-M3)
 * 100% dummy synthetic schedule, tasks, and goals so M1 deterministic briefing works offline.
 */

export function createSyntheticCalendarTasks() {
  const syntheticEvents = [
    {
      id: "evt_syn_001",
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
    title: "[합성] SONSEO OS M1 검증 보고서 초안 작성",
    lastCheckpoint: "테스트 실행 로그 확인 직전 중단됨",
    firstTinyStep: "터미널을 열고 `npm test` 한 줄만 실행해 결과 확인하기 (약 2분)",
    rewardHint: "5분 첫 행동만 끝내면 따뜻한 음료 한 잔과 10분 휴식!"
  };

  return {
    async listTodayEvents() {
      return structuredClone(syntheticEvents);
    },
    async listOpenTasks() {
      return structuredClone(syntheticTasks);
    },
    async listActiveGoals() {
      return structuredClone(syntheticGoals);
    },
    async getPausedTask() {
      return structuredClone(syntheticPausedTask);
    }
  };
}
