# 개발자 모드 설계 기록 — 2026-12-28 (KST)

- 요청: 손서가 개발자 모드 도입 검토와 설계 문서 세 개를 요청했다. 구현, 화면 변경, 배포, 병합은 범위에 없다.
- 기준: 원격 main `4fc627b`, PR 17(`68232de`, 열려 있음)의 변경도 읽었다.
- 만든 것: `docs/DEVELOPER_MODE_SPEC.md`, `docs/DEVELOPER_MODE_ARCHITECTURE.md`, `docs/DEVELOPER_MODE_ROADMAP.md`, 이 기록. 기존 파일은 고치지 않았다.
- 확인한 방법
  - 합성 저장소와 일부러 실패하게 한 구글 연결로 Worker를 불러 어떤 오류가 `audit_logs`에 남는지 보았다. 구글 끊김(200, `degraded`)과 핸들러의 502, 503은 남지 않았고, 예상 못 한 오류는 `INTERNAL_FAIL_CLOSED`로만 남았다.
  - 로컬 D1에 마이그레이션 13개를 적용해 `d1_migrations`, `quick_check`, `foreign_key_check`가 읽히고 `integrity_check`는 막히는 것을 보았다.
  - 기준 main에서 `npm test` 391개 통과, `npm run scan:secrets` 통과.
- 운영 서버, 운영 D1, 실제 구글, 실제 폰에는 접속하지 않았다.
- 다음: 손서가 로드맵 5장의 결정을 내리면 DM-1부터 시작한다.
