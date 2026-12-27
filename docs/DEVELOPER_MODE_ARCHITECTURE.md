# 개발자 모드 구조

2026-12-28 (KST) · 설계안, 승인 전 · 기준 main `4fc627b`

무엇을 왜 만드는지는 [DEVELOPER_MODE_SPEC.md](DEVELOPER_MODE_SPEC.md)에 있다. **[사실]**, **[추론]**, **[의견]** 표시는 같은 뜻이다.

## 1. 원칙

1. 새 로그 시스템을 만들지 않는다. 서버는 `audit_logs`, 화면은 작은 기기 기록 하나만 쓴다.
2. 기록은 늘 조금 남기고, 점검은 눌렀을 때만 한다. 오류가 난 뒤에 모드를 켜도 앞의 기록이 있어야 하기 때문이다.
3. 보고서는 화면에서 만든다. 서버에 저장하지 않는다.
4. D1 표를 바꾸지 않는다. 그래서 D1 적용 때문에 배포가 멈추지 않는다.

## 2. 흐름

```text
[웹]                                       [Worker]
apiFetch 실패 ─→ diag-log.js (기기, 50건)      모든 응답 ─→ 5xx, degraded면 audit_logs
화면 오류    ─→        │                                         │
                       │                                         ▼
dev-board.js ──────────┤◀── GET  /api/dev/errors ───── audit_logs 읽기
 (모드를 켜야 받음)     │◀── GET  /api/dev/status ───── D1 읽기, Worker 버전
                       │◀── POST /api/dev/check ────── 구글 네 곳 작은 읽기
                       ▼
          diag-report.js ─→ 미리보기 ─→ 복사, 파일 저장
```

Pages 중계(`functions/api/[[path]].js`)는 `/api/*`를 이미 넘기므로 고치지 않는다. [사실]

## 3. 서버

### 3.1 기록 보강 (화면보다 먼저)

핸들러마다 고치지 않고 한곳에서 한다.

- `jsonResponse`가 만든 응답의 `code`, `error_code`, `degraded`를 `WeakMap`에 적어 둔다. 응답 본문과 헤더는 바뀌지 않는다.
- `createWorkerApp`의 `fetch`가 응답을 내보내기 전에 이 값을 보고, **5xx이거나 `degraded`이고 그 요청이 아직 기록되지 않았으면** `safeAudit`을 한 번 부른다. `layer`는 `WORKER_RESULT`, `decision`은 `FALLBACK`이다.
- `action`은 `GET /api/tasks/:id/update`처럼 id를 지운 주소로 적는다. 지금은 실제 경로가 그대로 들어간다. [사실]
- 마지막 `catch`는 오류를 받아 종류만 나눈다: `INTERNAL_D1`, `INTERNAL_TIMEOUT`, `INTERNAL_TYPE`, `INTERNAL_OTHER`. 이 값은 `audit_logs`와 콘솔에만 적고 밖으로는 지금처럼 `INTERNAL_FAIL_CLOSED`를 준다. 콘솔에는 오류가 난 함수와 줄도 적는다. 오류 메시지 원문은 자료가 섞일 수 있어 어디에도 적지 않는다.

**[추론]** D1이 고장 나면 이 기록도 남지 않는다. 그때는 기기 기록과 Cloudflare 콘솔이 남는다.

**[사실]** 안에서 `catch {}`로 원인을 버리는 핸들러(`now.js` 등)는 이렇게 해도 `NOW_UNAVAILABLE` 같은 겉 코드만 남는다. 한꺼번에 고치지 않고 그 파일을 고칠 일이 있을 때 원인 코드를 넘긴다.

### 3.2 새 주소

모두 `verifyOwnerRequest` 뒤에 둔다. `apps/worker/src/handlers/dev.js` 한 파일이다.

| 주소 | 하는 일 | 돌려주는 것 |
| --- | --- | --- |
| `GET /api/dev/status` | `d1_migrations`의 마지막 줄 하나, 마지막 `M6_BACKUP_EXPORT` 시각, 버전 값 | D1 상태, 스키마 이름, Worker 버전, 켜고 끈 설정(참, 거짓) |
| `POST /api/dev/check` | 고른 구글 항목을 한 번씩 읽기 | 항목마다 `state`, `code`, `ms`, `checked_at` |
| `GET /api/dev/errors?days=7` | `audit_logs`에서 `ALLOW`가 아닌 것 최대 200건 | 시각, 층, 정리한 주소, 코드, 요청 번호 |
| `POST /api/dev/integrity` (P1) | 명세 5장의 데이터 진단 | 진단마다 개수 |

- `check`와 `integrity`를 POST로 두는 것은 미리 불러오기나 새로고침으로 저절로 돌지 않게 하려는 것이다. 둘 다 자료를 바꾸지 않는다.
- `check`의 입력은 `tasks`, `calendar`, `memory`, `drive` 네 단어만 받는다.
- `errors`는 예전 기록의 주소도 읽을 때 같은 규칙으로 정리한다. `query_hash`는 돌려주지 않는다.
- 돌려주는 코드가 정해진 형식에 맞지 않으면 `UNKNOWN_CODE`로 바꾼다.

### 3.3 구글 점검

지금 연결 도구에는 읽기 전용 점검이 없다. `packages/google-bridge/src/probe.js`를 새로 만든다.

| 항목 | 부르는 것 | 받는 칸 |
| --- | --- | --- |
| 할 일 | 목록 1개 | `kind` |
| 캘린더 | 오늘 일정 1개 | `kind` |
| 기억 시트 | 시트 정보 | `spreadsheetId` |
| 드라이브 | 앱이 만든 파일 1개 | `files(id)` |

- `fields`로 제목을 아예 받지 않는다. 받은 값도 버리고 성공 여부와 걸린 시간만 남긴다.
- 제한 시간은 항목마다 8초다. 저절로 다시 하지 않는다.
- 할 일, 캘린더, 시트는 같은 토큰을 쓴다. 토큰이 거절되면 나머지는 '미확인: 구글 로그인 실패'로 적는다. 오류 하나를 세 개로 보이지 않게 한다. 드라이브는 토큰이 따로다. [사실]
- 같은 Worker 안에서 한 번 거절된 토큰은 다시 확인하지 않고 기억한다(`reauthRequired`). 점검은 **새로 만든 연결 도구**로 해야 지금 상태를 본다. [사실에서 나온 설계]
- 걸린 시간은 Worker가 바깥 응답을 기다린 시간이다. Worker의 시계는 계산만 하는 동안에는 가지 않으므로 계산 시간은 재지 못한다.

### 3.4 스키마 버전

- Worker에 기대하는 마이그레이션 이름을 상수로 두고, 저장소의 마지막 파일 이름과 같은지 시험으로 지킨다.
- D1의 값이 더 옛것이면 오류, 더 새것이면 주의(열만 더한 변경은 예전 Worker도 돈다).
- 로컬 D1에서 `d1_migrations` 읽기, `quick_check`, `foreign_key_check`가 되고 `integrity_check`는 막히는 것을 확인했다. [사실] 운영 D1에 `d1_migrations`가 있는지는 확인하지 못했다. 없으면 '미확인'으로 보여 준다.

### 3.5 데이터 진단 (P1)

- 지금의 할 일 읽기는 앱용 줄을 지우고 돌려주므로 중복 표시를 볼 수 없다. [사실] `task-model.js`에 원본을 한 번 읽어 개수만 세는 `inspect()`를 더한다. 쓰기 경로는 건드리지 않는다.
- D1 검사는 정해진 SQL 네 개를 한 묶음으로 보낸다.

## 4. 화면

| 파일 | 하는 일 | 언제 받는가 |
| --- | --- | --- |
| `diag-log.js` (새로) | 실패만 적는 기기 기록 | 늘. 100줄 안쪽 |
| `diag-report.js` (새로) | 자료를 받아 JSON과 Markdown을 만드는 순수 함수 | 진단 화면을 열 때 |
| `dev-board.js`, `dev.css` (새로) | 진단 화면 | 모드를 켜고 화면을 열 때 |
| `app.js` | `apiFetch`에서 실패를 `diag-log`로 넘기기, 화면 연결 | 기존 파일 |
| `index.html`, `sw.js` | 자리와 목록, 화면 번호 | 기존 파일 |

- 대부분의 화면 코드는 `apiFetch`를 받아 쓰므로 한곳에서 잡힌다. 메모 사진 올리기(`memo-media.js`의 XHR)와 날씨(`weather.js`)는 따로다. [사실]
- 기기 기록 한 줄: 시각, 방법, 정리한 주소, HTTP 상태, 코드, 요청 번호, 걸린 시간. 성공은 적지 않는다.
- 화면 오류는 오류 이름과 파일, 줄 번호만 적는다. 메시지는 적지 않는다.
- `localStorage`의 `diag.log`에 최근 50건, 7일까지 둔다. 저장이 막히면 메모리에만 두고 앱은 그대로 돈다.
- 새 파일은 저장소 규칙대로 `sw.js` 목록에 넣는다. `dev-board.js`와 `diag-report.js`는 켤 때 미리 받지 않도록 `modulepreload`에서 뺀다. 지금 규칙(`docs/DECISIONS.md`)의 예외이므로 구현할 때 그 문서에 적는다.
- `/api/*`는 Service Worker가 건드리지 않고 응답도 `no-store`다. 구글 자료를 캐시하지 않는 원칙이 그대로 지켜진다. [사실]
- 로그인이 끝나면 `/api` 요청이 로그인 화면으로 넘어가 네트워크 오류처럼 보일 수 있다. [추론] 진단 요청은 `redirect: "manual"`로 보내 둘을 나눈다. 실제 Cloudflare Access에서 확인해야 한다.

## 5. 버전과 커밋

| 값 | 얻는 곳 | 지금 되는가 |
| --- | --- | --- |
| 실행 중인 화면 | `SCREEN_VERSION` | 된다 |
| 배포된 화면 | `/sw.js`를 `no-store`로 읽어 캐시 이름에서 | 된다 |
| 안드로이드 앱 | `SonseoPhone.version()` | 된다 |
| Worker 버전 | `version_metadata` 바인딩(id, tag, 시각) | 설정 한 줄 추가 |
| Worker 커밋 | 배포할 때 `wrangler deploy --tag <짧은 SHA>` | 자동 배포(PR 17) 뒤 |
| 웹 커밋 | 배포할 때 만드는 `build.json` | 자동 배포(PR 17) 뒤 |

PR 17이 합쳐지기 전에는 커밋을 '미확인'으로 둔다. 손으로 적은 커밋은 실제 배포와 다를 수 있어 쓰지 않는다.

## 6. 보관

- 기준: 서버 30일과 5,000건 중 먼저 닿는 쪽, 기기 7일과 50건.
- 서버 정리는 이미 5분마다 도는 `scheduled`에 하루 한 번 넣는다. 한 번에 500건까지만 지운다.
- 마지막 `M6_BACKUP_EXPORT` 한 줄은 남긴다. 백업 시각을 여기서만 알 수 있기 때문이다.
- **예전 기록을 지우는 일이라 손서의 승인이 먼저다.** 승인 전에는 읽기만 하고 지우지 않는다.

## 7. 비용

2026-12-28에 본 Cloudflare 무료 요금제 한도: Worker 요청 하루 10만 번, 한 번에 바깥 호출 50번, D1 읽기 하루 500만 줄과 쓰기 하루 10만 줄. 2026-09-01부터는 D1 한도를 넘으면 그날 UTC 자정까지 요청이 실패한다. 손서가 쓰는 요금제는 확인하지 못해 무료를 기준으로 잡았다.

| 동작 | Worker | D1 | 구글 |
| --- | --- | --- | --- |
| 평소(모드 꺼짐) | 0 | 0 | 0 |
| 실패 한 번 기록 | 0 | 쓰기 3줄 안팎(표와 색인) | 0 |
| 점검 한 번 | 3 | 읽기 수백 줄 이하 | 4, 토큰을 새로 받으면 최대 6 |
| 데이터 진단 한 번 (P1) | 1 | 메모 수에 비례 | 할 일 6 이상(목록 1, 목록마다 1쪽 이상) |
| 정리 | 0 | 하루 최대 500건 삭제 | 0 |

- **[추론]** 구글이 하루 종일 끊기고 안드로이드 앱이 15분마다 읽어도 앱당 하루 96번, 약 300줄 쓰기다. 한도의 1%가 안 된다.
- Google Tasks API 한도는 하루 5만 번이다. 점검은 영향이 없는 수준이다.
- 추가 요금은 0원으로 예상한다. 유료 서비스는 쓰지 않는다.

## 8. 위험

| 위험 | 막는 방법 |
| --- | --- |
| 보고서에 개인 글이 섞임 | 허용 목록, 심어 둔 글을 찾는 시험, 전체 미리보기 |
| 진단이 할 일을 바꿈 | 점검 코드는 GET 요청만. 다른 방법을 부르면 실패하는 시험 |
| 기록이 앱을 멈춤 | 기록 실패는 무시하고 원래 응답을 그대로 준다 |
| 오류 폭주로 D1 쓰기가 늘어남 | 요청 하나에 한 줄. 보관 한도 |
| 점검 결과를 오래 믿음 | 시각 표시, 10분 뒤 미확인 |
| 기록 코드가 응답을 바꿈 | 보강 전후의 응답 본문과 헤더가 같은지 보는 시험 |

## 9. 되돌리기

D1 변경이 없으므로 되돌리기는 웹, Worker 순서로 이전 배포를 고르면 된다. 새 웹이 예전 Worker를 만나면 `/api/dev/*`가 404이고, 진단 화면은 '서버가 아직 지원하지 않음'으로 보여 준다.

## 참고

- [버전 정보 바인딩](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/)
- [Workers 한도](https://developers.cloudflare.com/workers/platform/limits) · [D1 요금](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 무료 한도 적용](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)
- [D1에서 쓸 수 있는 PRAGMA](https://developers.cloudflare.com/d1/sql-api/sql-statements/) · [Google Tasks API 한도](https://developers.google.com/workspace/tasks/limits)
