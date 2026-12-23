# S1-1 할 일 저장 방식

다른 클라이언트와 AI가 같은 원본을 읽도록 Google Tasks에 저장한다. D1에 별도 표를 만들면 두 원본의 변경과 충돌을 동기화해야 한다. Tasks 리소스에 별표 필드가 없고 due에는 시각이 보존되지 않아 제목과 메모에 표시한다.

| 항목 | Google Tasks 표현 |
| --- | --- |
| 제목·날짜·완료 | `title`, `due`, `status` |
| 마감일 | `deadline = {date:{year,month,day}}`, 지울 때 빈 객체 |
| 별표 | 제목 앞 `★ ` |
| 1·2·3순위 | `1순위`, `2순위`, `3순위` 목록 |
| 순위 없음 | `GOOGLE_TASK_LIST_ID` 또는 `@default` |
| 보관 | `보관함` 목록 |
| 하위 항목·순서 | `parent`, `position` |
| 시간 | 메모 한 줄 `SONSEO_TIME_KST=HH:MM` |
| 하위 항목 순위 | `SONSEO_PRIORITY=1`, `2`, `3` 중 한 값. 순위 없음은 줄 제거 |
| 보관 전 순위 | `SONSEO_ARCHIVED_FROM=0`부터 `3`까지 |
| 앱에서 추가한 시각 | `SONSEO_CREATED=<UTC ISO>` |
| 중복 확인 | `SONSEO_CREATE_KEY=<SHA-256>` |

동일 이름은 첫 목록을 선택한다. 하위 항목의 순위는 부모와 분리되지 않도록 메모만 바꾼다. 앱용 형식 전체와 일치하는 줄은 예약되어 사용자 메모 입력에서 거절한다. 원문과 앱용 줄을 합쳐 8,192자를 넘으면 저장하지 않는다.

[Tasks 리소스](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks) · [목록 간 이동](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/move)

# 지금 할 일 카드 저장 위치 결정

- 할 일 자체(제목, 날짜, 순위, 완료 여부)의 원본은 계속 Google Tasks다. 지금 할 일 API로 할 일을 만들거나 고치거나 완료하지 않는다.
- D1(`now_state`, `now_events`)에는 앱에서 쓴 기록만 둔다: 모은 시간, 미룬 횟수, 못한 이유, 날마다 끝낸 수, 바라는 것 문구, 걸어 둔 보상, 타이머 상태.
- 아이디어는 기존 `POST /api/memos`에 `kind: "idea"`로 저장한다.

# 하루 시작 시간

- 하루가 바뀌는 시각을 사용자가 정한다(상태 탭, 00:00부터 12:00까지, 기본 00:00). `now_state`의 `day_start`에 자정부터 센 분으로 저장해 기기끼리 맞춘다.
- 지금 할 일 카드, 다시 짜기, 할 일 목록, 식물, 미루기 횟수의 '오늘'에 적용한다. Google에 저장하는 날짜와 시각, 시간표, 알림은 실제 날짜를 쓴다.
- 시작 시각보다 이른 시간의 할 일은 전날 밤의 일로 본다. '오늘'을 고르고 그 시간을 넣으면 다음 날짜로 저장하고 화면에 알린다.
