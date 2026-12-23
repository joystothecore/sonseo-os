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
