# Browser Popup Lifecycle & Native Dialog Constraints

WebExtension toolbar popups (`action.default_popup` → `popup/index.html`) are **ephemeral blur-to-close panels**: as soon as window focus leaves the popup, the browser closes the panel and unloads its `Document` and JS context, silently dropping pending DOM events (`change`), unfinished `await` chains, and unsaved local state.

## Why native dialogs fail in `popup/`

- **Firefox (all OSes, Bugzilla #1292701):** Opening `<input type="file">` or `<input type="color">` transfers focus to the OS dialog and immediately unloads `popup/index.html` before the `change` event can fire.
- **Chrome / Chromium:** Unloads the popup when native file/color dialogs steal focus on macOS/Linux (Wayland/window managers), and on Windows whenever the user clicks Explorer, the desktop, or `Alt+Tab` while locating a file.

## Surface routing matrix

| Surface | Lifecycle on blur | Permitted interactions |
| --- | --- | --- |
| `popup/index.html` (`src/popup/`) | **Ephemeral** — destroyed immediately on focus loss | Pure in-DOM controls (tabs, search, `createColorSwatches`, inline confirm boxes), clipboard copy, direct Blob downloads, and 1-click tab handoffs (`openManagerDashboard(view)`) |
| `manager/index.html` (`src/manager/`) | **Persistent** — full browser tab, survives OS dialogs and `Alt+Tab` | All `<input type="file">` flows (JSON backup import), settings/log management (`?view=settings`), and multi-step workflows where users switch windows |
| YouTube `content/` (`src/content/`) | **Tab-bound** — lives with the YouTube tab | In-page custom DOM controls (sidebar, inline pills/popovers, `Alt+Y` launcher, collector toolbar, toast) |

## Implementation rules

1. **Route file inputs to the persistent Manager tab:** Place `<input type="file">` exclusively in `src/manager/` (e.g. `src/manager/settings-view.ts` at `manager/index.html?view=settings`). From `src/popup/`, route the entry action directly via `openManagerDashboard("settings")` in one step so the user never configures a screen twice.
2. **Use in-DOM UI instead of native modal/picker dialogs in `popup/`:** Use `createColorSwatches` (`src/ui/`) instead of `<input type="color">`, and inline confirmation rows (`.ts-cat-confirm-box`) instead of `window.alert()`, `window.confirm()`, or `window.prompt()`.
3. **Commit mutations through `background` immediately:** Dispatch state mutations to the background coordinator via `requestRuntime` / `stateStore.commitStateMessage` on user action rather than buffering unsaved edits across multiple steps in popup memory.

## Verification check (when touching `src/popup/`)

- Zero `<input type="file">` or `<input type="color">` elements created inside `src/popup/`.
- Zero `window.alert`, `window.confirm`, or `window.prompt` calls inside `src/popup/`.
- Any workflow requiring an OS file picker or external window focus opens or focuses `manager/index.html` via `TUBESHELF_OPEN_MANAGER`.
