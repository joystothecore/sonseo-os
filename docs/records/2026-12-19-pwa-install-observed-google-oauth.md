# 2026-12-19 — PWA 설치 실기기 확인 및 Google 연동 장애

## 확인 결과
- 사용자 제공 Android 화면에서 독립 실행 PWA 확인: 설치 성공. Pages 배포 ID prefix `48521d98`, main PWA commit `597292f750464bf110a8b7a65157952e7243bd70` (이전 검수 기록 참조).
- 실행 시 `GOOGLE_OAUTH_REAUTH_REQUIRED`, `MEMORY_LIST_FALLBACK` 표시. PWA 설치 성공과 Google 연동 정상 여부는 별개로 판정.

## 코드 근거 및 가설
- `packages/google-bridge/src/live-google.js`: Google token endpoint의 오류 응답에서 HTTP 400/401 또는 invalid_grant이면 재인증 필요 상태 설정. 로그 `GOOGLE_OAUTH_REFRESH_ERROR`에 HTTP 상태와 오류 코드만 기록.
- `apps/worker/src/runtime.js`: Google Calendar/Tasks 및 Sheets 기억 어댑터가 설정된 경우 동일한 OAuth client 사용.
- `apps/worker/src/handlers/memory-read.js`: 기억 조회 예외 시 MEMORY_LIST_FALLBACK 반환. 따라서 공통 OAuth 갱신 장애 가능성이 높지만 정확한 provider 오류 및 Sheets 연동 상태는 로그 확인 전 미확정.
- Google OAuth 외부 앱 Testing 상태라면 refresh token 7일 만료 가능성도 있음. 현재 설정 미확인.

## 보호 및 다음 단계
- 운영 DB 변경, 토큰 조회/노출/교체, 인증 정책 변경, 코드 수정, 신규 배포 없음. 데이터 삭제 증거 없음. 추가 비용 0원.
- 기존 브라우저와 PWA의 동일 오류 여부 확인 및 Worker 로그에서 `GOOGLE_OAUTH_REFRESH_ERROR` 상태와 오류 코드만 확인. 토큰과 개인정보 공유 금지. 원인 확정 후 필요한 최소 복구 범위 승인 요청.
- 기록은 기존 격리 브랜치에만 추가. main 추가 변경 없음.
