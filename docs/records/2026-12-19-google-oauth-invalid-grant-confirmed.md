# 2026-12-19 — Google OAuth 갱신 거부 확인

- 사용자 제공 운영 Worker 필터 로그: `GOOGLE_OAUTH_REFRESH_ERROR 400 invalid_grant` (03:16 KST).
- Google token endpoint가 기존 refresh grant를 거부하는 직접 원인 확인. PWA 설치 및 Pages 배포는 성공 상태 유지. Calendar 오류와 기억 조회 fallback의 공통 인증 장애 가능성이 높음; Sheets 정상 여부는 재인증 후 확인 필요.
- 세부 원인(External Testing 7일 만료, 철회 등)은 아직 미확인. Google Auth Platform Audience에서 현재 publishing status를 읽기 전용으로 확인할 것.
- 복구 후보: 기존 OAuth 클라이언트 및 필요 권한 재사용, 만료 반복 원인 확인, 승인 후 신규 refresh token을 운영 Worker의 기존 Secret에만 교체. 토큰/비밀키/개인정보는 기록하지 않음. 기존 DB와 파일 보존. 복구 후 Calendar 및 기억 조회를 각각 검증.
- 인증 정책, OAuth secret, 운영 DB 및 코드 변경 없음. 신규 배포 없음. 추가 비용 0원. 기존 격리 브랜치에 기록 추가만 수행.
