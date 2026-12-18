# Antigravity Figma MCP 연결 점검 기록 — 2026-12-19 (KST)

- 목적: Antigravity에 연결된 Figma Remote MCP 환경의 읽기 전용 연결·도구·스킬·디자인 데이터 조회 가능 여부 검증.
- 대상: `https://www.figma.com/design/zlakvo5KeHvgfhNSWlUY7z?node-id=114-752` (파일 키 `zlakvo5KeHvgfhNSWlUY7z`, 노드 `114:752`).
- 제약 준수: 읽기 전용 검증만 수행. 디자인 수정, 파일 생성, 권한 변경, 댓글 상태 변경, 추가 비용 발생 및 개인정보(이메일·사용자 ID·핸들 등) 기록·전송 없음.

## 검증 결과 요약

| # | 점검 항목 | 판정 | 근거 및 요약 |
|---|---|---|---|
| 1 | Remote MCP 연결 여부 | **PASS** | `figma_figma` MCP 서버 연결 및 `whoami`, `get_metadata`, `get_variable_defs`, `get_comments`, 읽기 전용 `use_figma` 호출 정상 응답. |
| 2 | 사용 가능한 Figma MCP 도구 목록 | **PASS** | `figma_figma` 서버에서 총 60개 지연 로드(Lazy) 도구 확인 (`whoami`, `get_metadata`, `get_design_context`, `get_variable_defs`, `get_comments`, `use_figma`, `generate_figma_design`, `create_new_file`, `search_design_system`, `weave_*` 등). |
| 3 | `use_figma` 및 `generate_figma_design` 지원 여부 | **PASS / 미검증** | `use_figma`: **PASS** (도구 등록·스키마 확인 및 대상 파일 읽기 전용 Plugin API 실행 성공). `generate_figma_design`: 도구 등록·스키마는 확인되었으나 실제 캡처 호출은 쓰기/세션 생성이 수반되어 읽기 전용 제약상 **미검증**. |
| 4 | `figma-use` 및 관련 디자인 스킬 설치 여부 | **PASS** | `figma` 플러그인 내 총 18개 스킬 설치 확인 (`figma-use`, `figma-generate-design`, `figma-generate-library`, `figma-design-to-code`, `figma-code-connect`, `figma-code-workflows`, `figma-create-new-file`, `figma-generate-diagram`, `figma-implement-motion`, `figma-use-motion`, `figma-use-figjam`, `figma-use-slides`, `figma-3d-transforms`, `figma-generative-plugins`, `figma-shaders`, `figma-spec`, `figma-swiftui`, `figma-weave-workflows`). |
| 5 | Purple Edition 디자인 페이지 열람 | **PASS** | 문서 내 2개 페이지 확인: `0:1` (`01 · SONSEO OS Stage 1 — Scaffold`), `107:684` (`02 · Purple Edition — UX Draft`). 대상 노드 `114:752` (`Today · Fold7 Cover review`, 796×914) 내 `LIGHT · Cover 364` (`114:753`) 및 `DARK · Cover 364` (`114:885`) 프레임 열람 완료. |
| 6 | 컬러 변수, 텍스트 스타일, 컴포넌트 구조 조회 | **PASS** | 컬러 변수: 로컬 변수 컬렉션 5개(`Theme / Purple Edition (Draft)` 2모드·13개 포함), 전체 로컬 `COLOR` 변수 79개, 대상 노드 바인딩 컬러 변수 12개(`--purple-*`) 조회. 텍스트 스타일: 전체 33개 중 `Purple/*` 24개 조회(`카페24 프로업`, `PF Stardust S`, `PF Stardust S ExtraBold`). 컴포넌트 구조: `107:684` 페이지 내 최상위 `COMPONENT` 3개(`Purple / Bottom navigation / Today`, `Purple / Schedule event`, `Purple / Task row`) 및 `INSTANCE` 12개 확인. |
| 7 | 미해결 Figma 댓글 열람 가능 여부 | **PASS** | `get_comments(resolved=false)`로 `107:684` 페이지 미해결 루트 댓글 10건 정상 열람(노드 `114:752` 기준 9건, 캔버스 1건). |
| 8 | 읽기 및 쓰기 권한 구분 확인 | **PASS / 미검증** | 읽기 권한: **PASS** (메타데이터·변수·스타일·컴포넌트·댓글·읽기 전용 `use_figma` 모두 정상). 쓰기 권한: **미검증** (`whoami` 기준 Pro 플랜 `Full` 시트/`admin` 팀과 Starter 플랜 `View` 시트/`member` 팀이 공존하며 MCP 쓰기 도구도 노출되어 있으나, 대상 파일 소속 팀 확인 및 실제 쓰기 테스트는 읽기 전용 제약상 미수행). |

## 상세 관측 메모

- **미해결 댓글 주요 주제 (10건, `107:684`)**: 디자인 개요·컴포넌트 별도 구성(01번 캔버스 형식), 주간/월간 탭 화면 추가, 오늘의 동기부여 한 문장 영역(맞춤형 메모리 활용), 날씨 픽셀 아이콘 및 7일 날씨 픽셀 그래픽, 크기 조정, 스크롤 영역 표시, 24시간 타임테이블, 캘린더 API 색상값 연동 라벨 팔레트 자동 지정, 플러스 추가 버튼 강조.
- **후속 작업 전 확인 사항**: 실제 디자인 편집 작업을 승인받아 진행할 때, 대상 파일이 Pro `Full` 시트 팀 소속인지 먼저 확인하고 `figma-use` 및 `figma-generate-design`(또는 `figma-generate-library`) 스킬 절차에 따라 수행한다.
