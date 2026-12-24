# TubeShelf

유튜브 구독 채널을 카테고리·즐겨찾기로 정리하고, **KST(Asia/Seoul) 오늘 신규 영상 RSS 확인**과 **NotebookLM용 50개 단위 링크 수집**을 지원하는 Manifest V3 브라우저 확장 프로그램입니다.  
Firefox(MV3)와 Chrome/Chromium(MV3) 멀티 타겟 빌드를 지원하며 한국어·영어를 기본 제공합니다.

---

## 주요 기능

- **원클릭 구독 동기화 (`/feed/channels`)**
  - 현재 구독 목록을 자동 스크롤 스캔해 채널 ID(`UC...`), 이름, 핸들, 아바타를 로컬에 동기화합니다.
- **카테고리 · 즐겨찾기 & 전체 관리 탭**
  - 8색 팔레트 카테고리 생성/수정/순서 변경/삭제, 미분류 채널 필터, 일괄 분류(`+` / `-`) 및 전체 탭 대시보드(`manager/index.html`)를 제공합니다.
- **YouTube UI 통합**
  - **왼쪽 사이드바:** 구독 섹션 위에 `★ 즐겨찾기` 및 접기/펼치기 가능한 `📁 카테고리` 섹션을 주입합니다.
  - **인라인 컨트롤:** 채널 페이지·시청 페이지의 구독 버튼 옆에 `[★]` / `[📁 분류]` 버튼을 추가합니다.
- **빠른 실행기 (`Alt+Y`)**
  - 어느 YouTube 페이지에서든 `Alt+Y`로 Spotlight 스타일 퀵 런처를 열어 **한글 초성 검색**(예: `ㄱㅂ`)과 키보드 조작(`↑`/`↓`, `Enter`, `S`, `C`)으로 채널 이동 및 최신 RSS 영상 링크 복사를 실행할 수 있습니다.
- **NotebookLM 링크 수집기**
  - 검색 결과(`/results`), 채널 동영상(`/@handle/videos`), 재생목록(`/playlist`)에서 1줄 수집 툴바와 팝업 탭으로 URL을 수집합니다.
  - Shorts 제외(기본 ON), 자동 스크롤(`100` / `200` / `300` / `500`), 50개 청크 단위 클립보드 복사를 지원합니다.
- **KST 오늘 신규 RSS (`오늘 +N`)**
  - 알림(`🔔`)이 켜진 카테고리의 채널 RSS(`feeds/videos.xml`, 동시 요청 5, 15분 캐시)를 확인해 KST 기준 오늘 업로드된 영상 수와 링크 목록을 제공합니다.
- **JSON 백업 · 로그 · 다국어**
  - 팝업의 `[⚙]` 버튼은 Firefox/Chrome 팝업 포커스 상실 닫힘을 방지하기 위해 전체 탭 매니저의 **`백업 & 디버그 설정`(`manager/index.html?view=settings`)**으로 바로 열립니다.
  - 구독 동기화 실행, `merge` / `overwrite` 모드의 JSON 백업 내보내기·가져오기, 6단계 회전 로그(`.log` 다운로드/비우기), 한국어/영어 i18n(317개 키)을 지원합니다.

---

## 설치 방법

### Firefox (데스크톱 v140.0+)
1. 저장소에 포함된 AMO 서명 패키지 [`release/d6b329fafc7f4686acd7-0.1.0.xpi`](./release/d6b329fafc7f4686acd7-0.1.0.xpi)를 다운로드합니다.
2. Firefox 주소창에 `about:addons`를 입력한 뒤 우측 상단 톱니바퀴(⚙) → **파일에서 부가 기능 설치...**에서 `.xpi` 파일을 선택해 설치합니다. *(열린 Firefox 창으로 `.xpi`를 드래그 앤 드롭해도 설치됩니다.)*
- **개발 중 임시 로드:** `npm run build:firefox` 실행 후 `about:debugging#/runtime/this-firefox` → **임시 부가 기능 로드**에서 `dist/manifest.json` 선택

### Chrome / Chromium (v111+)
1. Node.js 20+ 환경에서 Chrome 타겟을 빌드합니다:
   ```bash
   npm ci
   npm run build:chrome
   ```
2. `chrome://extensions`에서 **개발자 모드**를 켠 뒤 **압축해제된 확장 프로그램을 로드합니다**를 눌러 `dist-chrome/` 폴더를 선택합니다.

---

## 개발 · 검증 · 패키징 명령어

```bash
npm run verify            # typecheck + lint + test + build:all + verify:dist:all
npm run typecheck         # TypeScript strict 검사 (tsc --noEmit)
npm run lint              # Biome 정적 검사 및 포맷 확인
npm run test              # Vitest 단위·경계·통합 테스트 실행

npm run build:firefox     # Firefox MV3 번들 생성 (dist/)
npm run build:chrome      # Chrome MV3 번들 생성 (dist-chrome/)
npm run build:all         # Firefox + Chrome 동시 빌드
npm run watch             # Firefox 개발 워치 빌드
npm run watch:chrome      # Chrome 개발 워치 빌드

npm run pack:firefox      # Firefox 빌드·검증 후 AMO 제출용 ZIP 2종 생성 (release/*.zip)
```

---

## 권한 및 개인정보 원칙

- **최소 권한:** `storage`, `activeTab`, `tabs`, `clipboardWrite`
- **호스트 제한:** `https://www.youtube.com/*` 전용
- **데이터 수집 없음:** 외부 서버·분석 도구로 사용자 데이터를 전송하지 않으며, [`public/manifest.json`](./public/manifest.json)에 `data_collection_permissions.required: ["none"]`을 명시합니다.

---

## 문서

- 아키텍처 및 계층 경계 가이드: [`docs/architecture.md`](./docs/architecture.md)
- UI/UX 디자인 명세: [`docs/ui-design.md`](./docs/ui-design.md)
- 에이전트 규칙 및 팝업 수명주기 제약: [`AGENTS.md`](./AGENTS.md), [`docs/agents/popup-lifecycle.md`](./docs/agents/popup-lifecycle.md)
