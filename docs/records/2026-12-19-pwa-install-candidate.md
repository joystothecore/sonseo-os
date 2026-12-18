# PWA 설치 오류 격리 수정 기록 — 2026-12-19

## 목적과 범위
- Android 등에서 발생한 웹앱 설치 오류를 조사하고 설치 후보를 준비한다.
- 기준: `joystothecore/sonseo-os` main `24b96d52aadc1276572688d4e21c1e64746c09bd`.
- 작업: 웹 매니페스트, 아이콘 후보, 인증된 매니페스트 요청, 서비스 워커, 로컬 서버 MIME, 집중 테스트. 운영 DB 및 인가 정책은 변경하지 않는다.
- 일반 설치 결함 P2, 개인 데이터 및 인증 관련 캐시 검증은 P0 관점. 추가 결제 없음. main 병합·운영 배포 별도 승인 필요.

## 조사와 판단
1. 기준 버전의 매니페스트 `icons`가 빈 배열이다. Chromium 설치 가능 조건에 필요한 192·512px 아이콘 누락이 설치 실패의 유력 원인이다. 실제 기기 오류의 단독 원인임은 미확인.
2. HTML이 매니페스트를 링크하지만 인증이 필요한 환경에서 `crossorigin="use-credentials"`가 없다. Cloudflare Access가 해당 경로를 보호하는 경우 쿠키가 필요한 요청을 위해 이 속성을 추가했다. 실제 Access 구성·브라우저 동작은 미검증.
3. 저장소 트리에서 독립된 앱 로고 이미지를 찾지 못했다. 기존 화면의 `SONSEO OS` 텍스트 워드마크와 색상(`#e2e3e9`, `#2b1d20`)을 사용해 192·512 PNG 후보를 만들었다. 원래 외부 폰트는 로컬에 없어 대체 글꼴을 썼으며 기존 로고 이미지의 동일 복제가 아니다. **아이콘은 사용자 디자인 검토 전 시안**이다. maskable로 표시하지 않았다.
4. 기존 `sw.js`는 `/api/`, `/webhook/`을 제외한 동일 출처 GET 응답을 포괄적으로 캐시했으며 `/chat`, `/memory/`, 문서, 로그인 HTML 등이 저장되지 않는다는 주석을 코드가 보장하지 않았다. 실제 개인정보 캐시 발생 여부는 확인하지 않았다.

## 수정 후보
- 매니페스트에 `any` 192·512 PNG 아이콘 추가. HTML의 동일 출처 매니페스트 요청에 인증 정보 포함.
- 서비스 워커 v31: 허용된 정적 파일만 캐시하고 탐색 문서, 쿼리, API, 인증 리다이렉트, HTML, `private`, `no-cache`, `no-store` 응답은 캐시하지 않음. 설치 시 사전 캐싱 없이 성공. 이전 `sonseo-os-shell-` 캐시만 제거하고 다른 앱 캐시는 보존.
- 앱 진입 문서는 오프라인 캐시에서 제공하지 않음. 인터넷 또는 유효한 인증이 없으면 앱 최초 진입이 안 될 수 있다. 정적 자원에 한해서만 네트워크 오류 시 현재 캐시를 사용한다.
- 로컬 서버가 PNG와 SVG의 올바른 MIME을 제공하도록 함. Cloudflare 배포 설정 및 인증 규칙은 수정하지 않음.

## 검증 결과
- `node --test apps/web/test/pwa-install.test.mjs apps/web/test/web.test.mjs`: 5개 통과. PNG 매직·크기·MIME, 매니페스트 링크, 허용하지 않은 경로·HTTP 메서드, 로그인 HTML·리다이렉트·비공개 응답, 오프라인 정적 폴백, 이전 캐시 제거 및 기존 웹 회귀 시험.
- 테스트는 로컬 서버와 합성 응답으로만 진행. 운영 사용자 데이터, 토큰, 실제 Access 세션은 사용하지 않음.
- 실제 Chromium 설치성 시험: 미완료. 제공된 실행 환경의 `/usr/bin/chromium`이 없는 바이너리(`/usr/lib/chromium/chromium`)를 가리켜 브라우저 시작 실패.
- 실기기 Android 설치·독립 실행·재인증, Cloudflare Access 보호 상태, 인증 세션 만료, 매니페스트·아이콘의 실제 응답/리다이렉트·MIME, 기존 사용자 SW 업데이트/오프라인 시나리오는 미검증. 특히 Android 설치 서비스의 보호된 아이콘 접근은 브라우저와 환경에 따라 별도 확인 필요.

## 운영 반영 전 확인
1. 사용자에게 아이콘 시안을 보여 주고 디자인 승인. 디자인 승인과 배포 승인은 별개.
2. Cloudflare Git 연동 여부, 자동 프리뷰, 프리뷰 Access 보호 및 서비스 바인딩을 확인한다. PR 생성도 프리뷰를 유발할 수 있다.
3. 별도 승인된 보호 테스트 환경에서 로그인 후 매니페스트가 실제 JSON으로 응답하고 192·512 이미지가 올바른 MIME으로 도착하는지, Android에서 설치·실행되는지 확인. Access 로그인 화면이 대신 반환되면 보안 우회 없이 원인을 조사한다.
4. SW 업데이트 시 이전 캐시 제거, API/개인정보 미캐시, 만료 및 로그아웃, 정상/오프라인 동작을 점검. 필요 시 P0 독립 검토 후 보안 변경 및 main 반영·운영 배포에 대한 명시적 승인을 받는다.
5. 운영 반영을 승인받은 뒤 현재 main·운영 버전을 재확인하고 변경 범위를 검토한다. 장애 시 이전 배포로 롤백 가능하나, 이미 지워진 과거 브라우저 캐시는 복구되지 않는다.

## 출처
- https://developer.chrome.com/docs/lighthouse/pwa/installable-manifest/
- https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/crossorigin
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/
- https://developers.cloudflare.com/pages/configuration/git-integration/github-integration/
