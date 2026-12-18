# PWA 최종 검수 및 운영 반영 기록 — 2026-12-19 (KST)

- 승인: 사용자가 PWA 수정 후보 최종 검수 및 문제 없는 경우 main 반영·운영 배포를 명시 승인했다.
- 대상 코드: `8ac1626ef60cee740d07eee53e2c6fb356ab4bd0`, 기준 main `24b96d52aadc1276572688d4e21c1e64746c09bd`.
- 변경 범위: 앱 설치 메타데이터, PNG 아이콘, 기존 Cloudflare 인증 쿠키 전달, 정적 자원 캐시 안전성, 로컬 MIME, 집중 테스트 및 문서. API, Worker, D1 및 Cloudflare Access 정책 변경 없음.
- GitHub 후보의 변경 파일 검토 및 로컬 주요 파일 Git blob SHA 일치 확인. 기존 아이콘·글꼴 제한과 오프라인 문서 미제공은 후보 기록 참조.
- `npm_config_offline=true node --test apps/web/test/*.test.mjs`: 11/11 PASS (PWA 4, 기존 웹 1, 메모 2, 배포 방어 4).
- `npm_config_offline=true node scripts/deploy-web.mjs --json`: `WEB_DEPLOY_PREFLIGHT_PASS`, 프로젝트 `sonseo-os-web`, 출력 `public`, 바인딩 `SONSEO_API -> sonseo-os-worker`, `/api/*` → `api/[[path]].js:onRequest` 로컬 빌드 확인. 처음 설치 시 의존성 캐시 누락 오류가 있었으나 이후 정식 사전 검사 성공.
- Chromium 실행 파일 없음으로 실제 브라우저 설치 미검증. 운영 매니페스트 비로그인 요청이 Cloudflare Access 로그인으로 이동함을 관측했다. 기존 인증 유지. 인증된 설치 자원 응답·Android 설치/실행은 운영 반영 이후 검증 필요.
- `wrangler whoami` 결과 현재 클라우드 작업환경은 Cloudflare 미인증 상태. 운영 배포 미실행. 자동 배포가 발생하지 않도록 커밋에 `[CF-Pages-Skip]` 사용. 기존 배포 경로의 Wrangler 인증 확보 후 공식 진입점으로 배포해야 한다.
- 다음: 승인된 main 반영 범위 재확인, 로그인된 환경에서 `npm run deploy:web -- --deploy --confirm` 실행, `npm run verify:web-deploy` 및 갤럭시 설치 확인. 오류 발생 시 기존 Pages 배포 버전으로 롤백 계획 확인. 운영 데이터 변경 및 추가 비용 없음.
