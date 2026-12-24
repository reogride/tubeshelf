---
name: verify-tubeshelf
description: >-
  Project-local verification workflow for TubeShelf Firefox and Chrome MV3 add-ons.
  Runs end-to-end static analysis, domain purity tests, unit tests, i18n parity checks,
  esbuild multi-target bundling (dist/ & dist-chrome/), and MV3 package integrity verification,
  plus provides Firefox about:debugging and Chrome chrome://extensions smoke-test checklists.
---

# Verify TubeShelf (`verify-tubeshelf`)

Run this workflow before finishing any ticket, refactoring shared layers, or preparing a Firefox `about:debugging` package.

---

## 1. Automated Verification Command

Execute the full end-to-end gate from the repository root:

```powershell
npm run verify
```

(`npm run verify` runs `npm run check`, executing all 5 gates in sequence.)

### Stage Breakdown

| Stage | Command | What It Verifies |
| :--- | :--- | :--- |
| 1. Typecheck | `npm run typecheck` (`tsc --noEmit`) | Strict TypeScript (`strict`, `noUncheckedIndexedAccess`, `resolveJsonModule`), `@types/firefox-webext-browser`, valid `I18nKey` keys. |
| 2. Lint & Format | `npm run lint` (`biome check src tests scripts`) | Unused imports/variables, `noExplicitAny`, `noConsole`, import sorting, formatting. |
| 3. Unit & Boundary Tests | `npm run test` (`vitest run`) | All pure domain logic (`chosung`, `url-normalizer`, `rss-parser`, `kst-filter`, `storage-schema`, `log-buffer`, `selection`), messaging, background coordinator & RSS batching, workflows, UI/content integration, `architecture-boundary.test.ts` (`src/domain/` purity + `src/shared/runtime/` boundary), and `i18n.test.ts` (`ko`/`en` key & placeholder parity + zero `innerHTML`). |
| 4. Production Bundle | `npm run build:all` (`node scripts/build.mjs --target=firefox|chrome`) | Clean dual-target builds via `esbuild`: `dist/` targeting `firefox109` and `dist-chrome/` targeting `chrome111` (ESM background/popup/manager, IIFE `content/index.js` + Chrome MAIN-world `content/page-bridge.js`, prepended CSS tokens, raster PNG icons). |
| 5. MV3 Package Integrity | `npm run verify:dist:all` (`node scripts/verify-dist.mjs --target=firefox|chrome`) | Verifies both `dist/` (Firefox MV3: `strict_min_version >= 140.0`, unique UUID `gecko.id`, `data_collection_permissions.required: ["none"]`, `background.scripts`) and `dist-chrome/` (Chrome MV3: `minimum_chrome_version >= 111`, `background.service_worker`, no `browser_specific_settings`, 16/32/48/128 PNG signature + IHDR sizes, `world: "MAIN"` `page-bridge.js`), plus minimal permissions, strict `https://www.youtube.com/*` host scope, `__MSG_*__` tokens, `ko`/`en` parity, IIFE checks, and no `.map`/`node:` leaks. |

---

## 2. Static Architecture & UI Invariants

Confirm no regressions against project rules:

- **Domain & Runtime Boundaries:** `src/domain/` contains zero `document.`, `window.`, `browser.`, or `chrome.` references, and raw `browser.` / `chrome.` references are isolated exclusively inside `src/shared/runtime/` (`tests/architecture-boundary.test.ts`).
- **Type & DOM Safety:** Zero `any`, zero `innerHTML`, zero `console.log` in extension code (`createLogger` from `src/shared` only).
- **i18n Completeness:** All user-facing strings resolve via `t(...)` / `localizeError(...)` in `src/shared/i18n.ts` and exist in both `public/_locales/ko/messages.json` and `public/_locales/en/messages.json`.
- **UI Design Tokens:** Content and extension views follow `docs/ui-design.md` (`--yt-*` / `--ext-*` / `--ts-*` CSS variables, YouTube Dark/Light support, >= 12px text).

---

## 3. Firefox `about:debugging` Manual Smoke Checklist

After `npm run verify` reports `PASS`:

1. Open `about:debugging#/runtime/this-firefox` in Firefox Desktop (v140+, or install signed `.xpi` via `about:addons` after AMO unlisted signing via `npm run pack:firefox`).
2. Click **Load Temporary Add-on...** (`임시 부가 기능 로드`) and select `dist/manifest.json`.
3. Verify zero manifest warnings on the debugging card.
4. Open `https://www.youtube.com` (test both **Dark** and **Light** appearance):
   - **F1 (Sync & Manager):** Run 1-click subscription sync (`/feed/channels`), confirm 2-stage toast (`구독 동기화 중...` -> `동기화 완료`), create/rename/recolor/reorder/delete categories, filter uncategorized, and open full-tab dashboard (`manager/index.html`).
   - **F1 Inline Controls:** Open a channel page and a watch page; verify `[★]` and `[📁 분류]` appear beside Subscribe and persist selections.
   - **F2 (Sidebar & Quick Launcher):** Confirm left sidebar shows `★ 즐겨찾기` & collapsible `📁 카테고리`, channels open `/videos`, and `Alt+Y` opens the Spotlight launcher (`↑↓`, `Enter`, `S`, `C`, Korean chosung search like `ㄱㅂ`).
   - **F3 (Link Collector):** Open `/results`, `/@channel/videos`, `/playlist`; test `Shorts 제외` (default ON), `더 불러오기`, chunk copy (`1~50`), and Popup `📋 링크 수집` -> `현재 페이지`.
   - **F4 (KST Today RSS):** Enable `🔔` on a category, verify `오늘 +N` badges in sidebar/popup and copy links in Popup `📋 링크 수집` -> `오늘 신규 (KST)`.
   - **F5 (Backup, Logs, Locale):** Click Popup `[⚙]` and verify it opens `manager/index.html?view=settings` directly in one step; test JSON Export/Import (`merge` / `overwrite`), 6-level log download (`.log`) & clear, and verify Korean/English localization.

---

## 3b. Chrome `chrome://extensions` Manual Smoke Checklist

After `npm run verify` reports `PASS`:

1. Open `chrome://extensions` in Chromium/Chrome (v111+) and enable **Developer mode**.
2. Click **Load unpacked** and select `dist-chrome/`.
3. Verify the toolbar/extension icons (`16`/`32`/`48`/`128` PNG) render crisply and zero manifest/service-worker errors appear.
4. Open `https://www.youtube.com` and check `<html data-tubeshelf-page-bridge="1">` is set at load and inline `[★]` / `[📁 분류]` + `/feed/channels` 1-click sync extract `UC...` IDs cleanly via the `MAIN`-world bridge (`content/page-bridge.js`).
5. Smoke-check sidebar, `Alt+Y` launcher, popup tabs/collector bar, KST today badges, and manager tab persistence across Service Worker suspend/resume.

---

## 4. Common Remediation

- Formatting or import order error -> run `npm run lint:fix`, then re-run `npm run verify`.
- Missing locale key or placeholder mismatch -> update both `public/_locales/ko/messages.json` and `public/_locales/en/messages.json`.
- Chrome icon asset update -> re-run `node scripts/generate-icons.mjs` if `public/icons/tubeshelf.svg` changes.
- Firefox AMO unlisted submission bundles -> run `npm run pack:firefox` to generate POSIX-safe `release/tubeshelf-firefox-v<version>.zip` and `release/tubeshelf-source-v<version>.zip`.
- `dist/` or `dist-chrome/` check fails -> confirm `public/` or `scripts/` changes were rebuilt with `npm run build:all` before `npm run verify:dist:all`.
