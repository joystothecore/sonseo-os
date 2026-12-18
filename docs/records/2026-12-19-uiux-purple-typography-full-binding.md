# 2026-12-19 · Purple Edition 타이포그래피 24종 전수 적용 및 개발서 정본 반영

- **작성일 (KST)**: 2026-12-19
- **작성자**: Antigravity (UI/UX 공동 개발)
- **대상 브랜치**: `design/ux-redesign-20261219` (운영 코드·DB·배포·`main` 무변경)
- **비용**: 추가 비용 ₩0

> [!WARNING]
> **시각 검수 PASS 판정 철회 및 재검토 (2026-12-19 독립 검수 반영)**
>
> - **판정 상태**: 기존 시각 검수 PASS 판정 철회 · **실제 픽셀 렌더링 정상화 검증 전까지 디자인 승인 대기 유지**.
> - **발견 사항 (ChatGPT 독립 검수)**: `473/473` 텍스트의 `textStyleId` 연결 및 `fontName`/`fontSize` 속성은 정상이나, **390개 노드(`139:*` 11, `140:*` 44, `141:*` 335)**의 글리프 렌더링 캐시(`derivedTextData`)가 Remote MCP 생성 당시 `Noto Sans KR`로 동결되어 일반 고딕으로 표시되는 불일치가 확인되었다(`114:*` 83개만 Windows Figma Desktop 캐시로 픽셀 서체 정상 표시).
> - **대표 노드 대조 (`Purple/01 Brand/Wordmark` · `카페24 프로업 Regular 16px` · Remote MCP `hasMissingFont: true`)**:
>   - `114:759` (`Today` `SONSEO OS`): `91×20` (`renderBounds 89.5×13.5`, 픽셀 서체 정상)
>   - `141:833` (`Week` `SONSEO OS`) · `141:1368` (`Month` `SONSEO OS`): `87×18` (`renderBounds 85.3×11.5`, 고딕 캐시 동결)
> - **Windows 로컬 환경 확인**: `%LOCALAPPDATA%\Microsoft\Windows\Fonts`에 `카페24 프로업`, `PF Stardust S`, `PF Stardust S ExtraBold` 3종 TTF 정상 설치 및 OpenType 이름 일치 확인. `Figma.exe` (`app-126.13.7`) 및 `figma_agent.exe` 실행 중.
> - **브라우저 자동화 상태**: Chrome DevTools MCP `list_pages`가 2회 연속 1분 타임아웃(`BLOCKED`)으로 중단되어 파일 미수정 상태로 대기 중. Windows Figma Desktop에서 대표 노드 `141:833` 단독 `Recompute text layout in selection` 검증 후 필요 범위(`107:684`)만 반영·전수 재검수 예정.

## 1. 작업 목적

사용자 요청에 따라 Figma `02 · Purple Edition — UX Draft` 페이지(`107:684`)에 남아 있던 미지정 텍스트 노드를 기존 24개 `Purple/*` 로컬 텍스트 스타일에 **100% 정리·바인딩(미적용 0건)**하고, 각 스타일 이름이 쓰이는 범위를 Google Drive 개발 설계서·개발 계획서·체크리스트에 정본으로 명시했다.

## 2. Figma 반영 및 검증 결과

- **대상 파일**: `https://www.figma.com/design/zlakvo5KeHvgfhNSWlUY7z`
- **대상 페이지**: `02 · Purple Edition — UX Draft` (`107:684`)
- **직전 버전 ID**: `2434445987163677216`
- **신규 저장 버전 ID**: `2434446468174563381` (`Purple Edition UX Draft — 100% Purple typography styles applied (2026-12-19)`)

### 2.1 보드별 적용 집계

| 보드 | 노드 ID | 전체 텍스트 | 스타일 적용 | 미적용 | 주요 레이아웃 정비 |
| --- | --- | ---: | ---: | ---: | --- |
| `Today · Fold7 Cover review` | `114:752` | 104 | 104 | 0 | 동기부여 카드 `h=34`, 24h 타임테이블 4개 2줄 행(`11:30`, `14:00`, `15:40`, `20:00`, `h=33`, `Title and time` 수직 정렬) + `NOW` 라인(`y=90`), `09:00` 행 6노드 제거(Light/Dark) |
| `Week · Fold7 Cover review` | `141:826` | 130 | 130 | 0 | 헤더 `h=52`, 배지 `이번 주 10건`, 주간 아젠다 행 `h=32`, `베이스 연습 (진행 중)` → `베이스 연습` 정리 |
| `Month · Fold7 Cover review` | `141:1361` | 162 | 162 | 0 | 헤더 `h=52`, 배지 `12/19 · 4건`, 선택일 이벤트 행 `h=42` (`332×238` 뷰포트) |
| `00 · Purple Edition — Design Overview` | `141:1962` | 60 | 60 | 0 | 보드 폭 `1520px`, `y=-680`, 컬럼·카드 `AUTO` 확장 및 `clipsContent=false`로 잘림 0건 |
| `00 · Purple Reusable Components` | `141:2158` | 17 | 17 | 0 | 위치 `x=1568, y=-680`, 보드 안내 7개 + 마스터 `Purple / Button · Add` 라벨 `139:859` 최종 바인딩 |
| **합계** | — | **473** | **473** | **0** | **100% 바인딩 완료** |

### 2.2 무결성 확인

- **마스터 컴포넌트 전파**: `Purple / Button · Add` 마스터 라벨(`139:859`)을 `Purple/05 Controls/Button Label`에 최종 바인딩해 전체 **8개 인스턴스**에 일괄 반영되었으며, 텍스트 오버라이드(`일정 추가` ×6, `추가` ×2) 모두 보존 확인.
- **기존 디자인 자산 보존**:
  - 기존 `Purple/*` 로컬 텍스트 스타일 24개 정의 무변경, **24/24 전부 실제 사용 중(미사용 0개)**.
  - 컬러 변수 컬렉션 `VariableCollectionId:107:685`: 21개 유지(기존 시맨틱 13개 + `cal/*` 8개).
  - 원본 Stage 1 페이지(`0:1`) 무변경(`origPageTopCount: 46`).
  - 미해결 검토 댓글 임의 해결 처리 없음(현재 미해결 루트 댓글 9건 확인).
- **시각 검수 (재검토 필요 — 상단 정정 공지 참조)**: 초기 5개 보드 육안 검수는 잘림·겹침 여부만 확인해 390개 노드의 고딕 글리프 캐시 잔존(`derivedTextData`)을 놓쳤으므로 **기존 PASS 판정을 철회**한다. Windows Figma Desktop에서 글리프 캐시 재계산 및 전수 재검수 완료 전까지 디자인 승인 대기 상태를 유지한다.
- **참고(헤드리스 폰트 제약)**: 원격 `use_figma` 런타임에는 `카페24 프로업`, `PF Stardust S`, `PF Stardust S ExtraBold`가 미설치되어 있어, 문구 수정·컨테이너 리사이즈를 먼저 수행한 뒤 `setTextStyleIdAsync()`를 적용했고 마스터 `139:859`를 마지막에 바인딩했다.

## 3. Purple 타이포그래피 24종 적용 범위 표

| # | 텍스트 스타일 이름 | 폰트 (Style) | 크기 | 사용 수 | 적용 범위 |
| ---: | --- | --- | ---: | ---: | --- |
| 1 | `Purple/01 Brand/Wordmark` | `카페24 프로업` (`Regular`) | 16px | 8 | 앱 상단 헤더 워드마크(`SONSEO OS`), 디자인·컴포넌트 보드 최상단 헤더 타이틀 |
| 2 | `Purple/02 Heading/Page Title` | `카페24 프로업` (`Regular`) | 25px | 6 | 각 화면 최상단 메인 제목(`오늘`, `주간 일정`, `2026년 12월`) |
| 3 | `Purple/02 Heading/Focus Title` | `카페24 프로업` (`Regular`) | 20px | 2 | NOW 강조 카드 핵심 일정 제목(`베이스 연습`) |
| 4 | `Purple/02 Heading/Section Title` | `카페24 프로업` (`Regular`) | 18px | 8 | 주요 콘텐츠 섹션 제목(`일정`, `오늘 할 일`) |
| 5 | `Purple/02 Heading/Event Title` | `카페24 프로업` (`Regular`) | 14px | 37 | 일정 카드·24h 타임테이블·주간/월간 일정 제목, 디자인 개요 컬럼 제목(`01`~`04`) |
| 6 | `Purple/03 Numeric/Date Label` | `카페24 프로업` (`Regular`) | 12px | 96 | 상단 날짜·주차 표기, 주간 스트립·월간 달력 일자 숫자(`1`~`31`), 주간 아젠다 날짜 헤더, 월간 선택일 헤더 |
| 7 | `Purple/03 Numeric/Weather Value` | `카페24 프로업` (`Regular`) | 16px | 2 | 날씨 카드 현재 기온(`-3°C`) |
| 8 | `Purple/03 Numeric/Current Range` | `PF Stardust S` (`Regular`) | 12px | 10 | NOW 카드 우상단 시간 범위(`14:00 – 15:00`), 섹션 카운트·범위 배지(`00:00–24:00 스크롤`, `2개`, `이번 주 10건`, `12/19 · 4건`) |
| 9 | `Purple/03 Numeric/Timeline Time` | `PF Stardust S ExtraBold` (`Regular`) | 13px | 33 | 24h 타임테이블 좌측 시간축 눈금(`11:30`, `14:00`, `15:40`, `20:00`), 주간·월간 일정 행 시작 시각 |
| 10 | `Purple/03 Numeric/Event Range` | `PF Stardust S ExtraBold` (`Regular`) | 11px | 38 | 일정 카드·타임테이블 내부 시간 범위(`11:30–12:30` 등), 디자인 개요 컬러 토큰·HEX 수치 라인 |
| 11 | `Purple/04 Body/Next Event` | `카페24 프로업` (`Regular`) | 12px | 4 | NOW 카드 다음 일정 안내, 오늘 상단 개인 기억 기반 ‘오늘의 동기부여 한 문장’ 본문 |
| 12 | `Purple/04 Body/Task Label` | `카페24 프로업` (`Regular`) | 13px | 5 | 할 일 체크박스 행 본문 |
| 13 | `Purple/04 Body/Shortcut Title` | `카페24 프로업` (`Regular`) | 13px | 9 | 하단 바로가기·요약 바 제목(`하루 운영`, `주간 핵심 할 일`), 디자인 개요 팔레트/원칙 카드 제목 |
| 14 | `Purple/05 Controls/Mode Label` | `카페24 프로업` (`Regular`) | 13px | 6 | 앱 헤더 우측 컨디션·모드 전환 버튼(`일반 ▾`) |
| 15 | `Purple/05 Controls/Button Label` | `PF Stardust S ExtraBold` (`Regular`) | 13px | 25 | 주요 액션 버튼(`하위 할 일`, `메모`, `Purple / Button · Add`의 `일정 추가`·`추가`, 주간/월간 이동 버튼 `‹`·`오늘`·`›`) |
| 16 | `Purple/05 Controls/Segment Active` | `PF Stardust S ExtraBold` (`Regular`) | 13px | 6 | 일간/주간/월간 활성 탭 라벨 |
| 17 | `Purple/05 Controls/Segment Default` | `PF Stardust S` (`Regular`) | 13px | 12 | 일간/주간/월간 비활성 탭 라벨 |
| 18 | `Purple/05 Controls/Inline Action` | `PF Stardust S ExtraBold` (`Regular`) | 12px | 4 | 인라인 액션·기능 표시(`일간 타임테이블 보기 ›`, `GCal 색상 매핑`) |
| 19 | `Purple/06 Caption/Status Label` | `PF Stardust S ExtraBold` (`Regular`) | 12px | 48 | 상태 배지·카테고리 태그(`지금 진행 중`, `오늘의 기억 한 문장`, `루틴`·`개인`·`음악`·`합주`·`공연`·`협업`, 디자인 보드 그룹명·마스터 컴포넌트 명칭) |
| 20 | `Purple/06 Caption/Supporting Text` | `PF Stardust S ExtraBold` (`Regular`) | 12px | 36 | 바로가기 보조 설명(`아침 · 일상 · 저녁 ›`, `완료 3 · 남음 2 · 보기 ›`), 스크롤 안내 문구, 월간 상단 보조 설명, 보드 설명 문구 및 보존 원칙 본문 |
| 21 | `Purple/06 Caption/Weather Condition` | `PF Stardust S ExtraBold` (`Regular`) | 11px | 37 | 날씨 상태(`맑음`), 주간·월간 요일 헤더(`일`~`토`), 픽셀 아이콘 에셋 명칭(`plus`~`rain`) |
| 22 | `Purple/07 Canvas/Review Label` | `PF Stardust S` (`Regular`) | 13px | 6 | Figma 리뷰 캔버스 전용 프레임 표기(`Light · 364 × 844`, `Dark · 364 × 844` — 앱 UI 비포함) |
| 23 | `Purple/08 Navigation/Tab Active` | `카페24 프로업` (`Regular`) | 11px | 7 | 하단 5탭 활성 탭(`오늘`) |
| 24 | `Purple/08 Navigation/Tab Default` | `카페24 프로업` (`Regular`) | 11px | 28 | 하단 5탭 비활성 탭(`대화`, `재시작`, `기억`, `상태`) |

## 4. Google Drive 개발 문서 개정 요약

공개 저장소 보안 정책에 따라 라이브 Google Drive/Sheets URL 및 파일 ID는 본 문서에 기재하지 않는다. 각 문서 직전 버전은 `99_ARCHIVE` 폴더에 백업 후 제자리 갱신했고, `문서 변경 이력` 시트에 3행을 추가했다.

| 문서 ID | 버전 변경 | 주요 개정 내용 |
| --- | --- | --- |
| `SONSEO-OS-S2-M0-SPEC` | `v1.1.0-draft` → `v1.2.0-draft` | §3.6 신설: 24종 스타일 이름·폰트·크기·적용 범위 표, 1:1 CSS 토큰 매핑·임의 폰트 금지·`07 Canvas/Review Label` 앱 제외·웹폰트 패키징 검증 원칙 명문화 |
| `SONSEO-OS-STAGE-03-PLAN` | `v1.0.3-draft` → `v1.0.4-draft` | §4에 항목 3 신설: Purple 타이포그래피 스타일 24종 적용 범위 기준 표 및 다기기 텍스트 잘림 0건 검증 기준 추가 |
| `SONSEO-OS-STAGE-03-CL` | `v1.0.12-draft` → `v1.0.13-draft` | 기존 `1/19 (5.3%)` 완료 상태 보존 · 부록에 `S3-UX-03` (`Purple 타이포그래피 24종 스타일 1:1 적용 및 다기기 텍스트 잘림 0건 검증`, `미착수 · 시안 승인 대기`) 추가 |

## 5. 미해결·후속 확인 사항

- 본 작업은 **사용자 시안 검토 및 승인 대기** 단계에서 종료한다.
- 실제 앱 구현 착수 전 `카페24 프로업`, `PF Stardust S`, `PF Stardust S ExtraBold` 웹폰트 라이선스·패키징·폴백 스택 검증 및 폴드7 커버·펼침·태블릿·PC 실기기 렌더링 검증이 필요하다.
- Figma 미해결 댓글은 임의 해결 처리하지 않았다(최종 승인 후 별도 정리).
