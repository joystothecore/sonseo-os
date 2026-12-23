# SONSEO OS 작업 규칙

- `apps/web`은 웹과 Pages, `apps/worker`는 API와 D1, `packages/core`는 공통 로직, `packages/google-bridge`는 Google 연동과 합성 환경을 담당한다.
- 저장소 루트에서 Node 22.19.0 이상으로 `npm ci`, `npm run scan:secrets`, `npm test`를 실행한다.
- 배포 전 웹은 루트의 `npm run check:web-deploy`, Worker는 `apps/worker`에서 `npx wrangler deploy --env production --keep-vars --dry-run`으로 먼저 확인한다. 모의 빌드는 운영 검증을 대신하지 않는다.
- main 변경과 배포는 손서의 명시적 승인이 필요하다. 유료 기능도 먼저 승인을 받는다. 화면은 승인된 시안을 기준으로 제작한다.
- 공개 저장소에 비밀값, 계정 정보, 실제 할 일이나 운영 로그를 남기지 않는다. 합성 데이터로 시험한다.
- 메모를 자르거나 미리보기로 덮어쓰지 않는다. 사용자 메모와 앱용 줄을 구분하고 생략된 필드는 보존한다. 결과가 불확실한 쓰기를 자동 반복하지 않는다.
