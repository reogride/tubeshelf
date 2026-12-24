# TubeShelf 아키텍처 & 공통 코드 재사용 가이드

이 문서는 여러 세션과 작업자가 협업할 때 **유틸리티·아이콘·UI 컴포넌트가 중복 생성되는 것을 방지**하고, 테스트 가능한 구조를 유지하기 위한 기준입니다.

---

## 1. 3계층 디렉토리 구조

```text
src/
├── domain/                 # [1계층] 순수 비즈니스 로직 (DOM / window / browser API 금지)
│   ├── index.ts            # 공개 API 배럴 카탈로그
│   ├── categories.ts       # 카테고리·즐겨찾기·일괄 분류·업서트 순수 로직
│   ├── selection.ts        # 다중 선택(visible select-all / prune / count) 순수 헬퍼
│   ├── errors.ts           # 구조화된 DomainError 코드 타입
│   ├── channel-scan.ts     # /feed/channels 스캔·정규화·머지 로직
│   ├── chosung.ts          # 한글 초성 추출 및 검색 매칭
│   ├── page-channel.ts     # 현재 YouTube 페이지 채널 식별 순수 로직
│   ├── url-normalizer.ts   # YouTube URL 정규화, 중복 제거, 필터링, 포맷팅, 50개 분할, 페이지 분류
│   ├── rss-parser.ts       # YouTube Atom XML 파싱
│   ├── kst-filter.ts       # Asia/Seoul(KST) 오늘 날짜 판별 및 RSS 집계/필터링
│   ├── storage-schema.ts   # 버전 관리 스토리지 스키마, 마이그레이션, JSON 백업 검증
│   └── log-buffer.ts       # 6단계 로그 레벨 필터링 및 1MB × 2슬롯 로테이션 순수 로직
│
├── shared/                 # [2계층] WebExtension 공통 어댑터 & 클라이언트 스토어·워크플로
│   ├── index.ts            # 공개 API 배럴 카탈로그
│   ├── runtime/
│   │   └── webext.ts       # Firefox Promise / Chrome callback(lastError) 브리지, 탭·스토리지 포트 + 인메모리 어댑터
│   ├── clipboard.ts        # 클립보드 복사 어댑터
│   ├── storage.ts          # 스토리지 스냅샷·키·정규화 어댑터 (tubeshelfState / tubeshelfLogs / 15분 tubeshelfRssCache)
│   ├── messaging.ts        # background ↔ content ↔ popup ↔ manager 타입 안전 메시지 계약 & requestRuntime
│   ├── state-store.ts      # 클라이언트 공통 상태 구독·커밋·세션 락 스토어 (createTubeShelfStateStore)
│   ├── workflows.ts        # 동기화 알림, RSS 링크 복사, 비디오 복사 포맷·실행 워크플로
│   ├── logger.ts           # 6단계 구조화 로거 (배경 위임 / 2×1MB 로테이션 저장 및 .log 내보내기)
│   └── i18n.ts             # i18n 헬퍼, 한국어 fallback 및 런타임/DomainError 현지화 (ko/en)
│
├── ui/                     # [3계층] 모든 화면이 공유하는 디자인 토큰 & DOM 컴포넌트
│   ├── index.ts            # 공개 UI 자산 배럴 카탈로그
│   ├── styles/
│   │   └── tokens.css      # YouTube 다크/라이트 + 팝업 공통 CSS 변수 (단일 출처)
│   ├── icons.ts            # 1.5px SVG 아이콘 팩토리 (인라인 SVG 복붙 금지)
│   └── components/
│       ├── avatar.ts       # 채널 원형 아바타
│       ├── category-pill.ts# 카테고리 색상 뱃지
│       ├── color-swatches.ts # 카테고리 8색 팔레트 선택기
│       ├── star-button.ts  # ★ 즐겨찾기 토글 버튼
│       ├── channel-row.ts  # 채널 리스트 행 (사이드바·팝업·런처 공용)
│       ├── search-input.ts # 초성 검색 입력창
│       ├── toast.ts        # 공통 알림 토스트
│       └── today-badge.ts  # KST 오늘 신규(`오늘 +N`) 배지
│
├── background/             # 백그라운드 서비스/워커 (index.ts, coordinator.ts, storage-store.ts, rss-service.ts)
├── content/                # 유튜브 DOM 조립 & 페이지 브리지 (index, page-lifecycle, page-bridge, page-bridge-protocol, sidebar, collector, launcher, inline-controls, sync, state-store, youtube-dom)
├── manager/                # 전체 탭 구독 대시보드 조립 전용 (index.ts: createManagerController, settings-view.ts: createManagerSettingsView)
└── popup/                  # 380px 툴바 팝업 조립 전용 (index, state, shell, favorites-tab, categories-tab, link-tab)

public/
├── manifest.json           # 기본 Firefox MV3 매니페스트 (`__MSG_*__`, UUID `gecko.id`, `strict_min_version: "140.0"`, `data_collection_permissions`, Chrome 빌드 시 `manifest-builder.mjs`가 변환)
├── icons/
│   ├── tubeshelf.svg       # 벡터 브랜드 아이콘 (Firefox 매니페스트 & HTML 뷰)
│   └── tubeshelf-{16,32,48,128}.png # Chrome MV3 매니페스트용 래스터 PNG 아이콘
└── _locales/
    ├── ko/messages.json    # 기본 한국어 번역 카탈로그 (317개 키)
    └── en/messages.json    # 영어 번역 카탈로그 (317개 키, 1:1 플레이스홀더 일치)

scripts/
├── manifest-builder.mjs    # `--target=firefox|chrome` 타겟 파싱 및 MV3 매니페스트 변환 (`dist/` / `dist-chrome/`)
├── generate-icons.mjs      # `public/icons/tubeshelf-{16,32,48,128}.png` 생성기 (외부 의존성 없음)
├── build.mjs               # esbuild 번들링 (`build:firefox` → `dist/`, `build:chrome` → `dist-chrome/`, `tokens.css` 병합)
├── verify-dist.mjs         # Firefox/Chrome MV3 패키지·권한·AMO 데이터 수집 선언·PNG 아이콘·`world: "MAIN"`·로케일·IIFE 무결성 검증
└── pack-firefox.mjs        # 무의존성 POSIX 경로 ZIP 패키저 (`release/tubeshelf-firefox-v*.zip` & `tubeshelf-source-v*.zip`)

.agents/skills/verify-tubeshelf/
└── SKILL.md                # 프로젝트 전용 원클릭 검증(`npm run verify`) & Firefox/Chrome 스모크 체크리스트
```

---

## 2. 중복 방지 및 경계 5대 원칙

1. **배럴 파일 먼저 확인 (Catalog First):**
   - 새 함수·타입·아이콘·DOM 컴포넌트를 만들기 전에 반드시 `src/domain/index.ts`, `src/shared/index.ts`, `src/ui/index.ts`를 먼저 확인하고 재사용합니다.
2. **2곳 이상 규칙 (Rule of Two):**
   - 서로 다른 2개 이상의 화면(예: 사이드바 + 팝업, 팝업 + 런처)에서 쓰이는 UI나 로직은 화면 디렉토리(`content/`, `popup/`)에 두지 않고 즉시 `src/ui/` 또는 `src/domain/`으로 승격합니다.
3. **도메인 순수성 & WebExtension 런타임 경계:**
   - `src/domain/`은 순수 TypeScript 모듈만 허용되며 `document`, `window`, `browser`, `chrome`을 직접 참조할 수 없습니다.
   - raw `browser.*` / `chrome.*` 접근은 `src/shared/runtime/` 내부로만 격리하며, Chrome 콜백/`lastError` 및 `sendResponse` 비동기 규약과 Firefox `Promise` 규약을 `webext.ts`에서 단일 브리지로 처리합니다. 나머지 `src/` 계층은 `RuntimeTransport`, `BackgroundRuntimePort`, `createTubeShelfStateStore`, `requestRuntime` 포트를 통해 통신합니다.
   - Chrome `ISOLATED` 월드에서 접근할 수 없는 페이지 컨텍스트(`ytInitialData`, Polymer `__data`)는 `src/content/page-bridge.ts`(`world: "MAIN"`, `document_start`) ↔ `src/content/page-bridge-protocol.ts` ↔ `YouTubePageReader`(`src/content/youtube-dom.ts`)의 동기 DOM 이벤트 브리지로 격리하며, Firefox에서는 ready 마커가 없으므로 브리지 이벤트를 발생시키지 않습니다.
   - 이 경계는 `tests/architecture-boundary.test.ts` 및 `tests/page-bridge.test.ts`로 자동 검증되어 `pre-commit` 훅에서 강제됩니다.
4. **타입 안전 메시지 계약:**
   - `background`, `content`, `popup`, `manager` 간 통신은 반드시 `src/shared/messaging.ts`의 판별 유니온(`discriminated union`)을 통해 주고받으며, 임의의 문자열 메시지나 `any` 캐스팅을 금지합니다.
5. **다국어 & 원클릭 검증 (`i18n` & `npm run verify`):**
   - 모든 사용자 노출 문자열·툴팁·오류 메시지는 `src/shared/i18n.ts` (`t` / `localizeError`)와 `public/_locales/{ko,en}/messages.json`을 통해 일원화합니다.
   - 변경 후에는 `npm run verify` (`typecheck`, `lint`, `tests/architecture-boundary.test.ts` 및 `tests/i18n.test.ts` 포함 `vitest`, `build`, `verify:dist`)로 전체 무결성을 검증합니다.
