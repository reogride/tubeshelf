## Agent skills

### Issue tracker

Issues and specs are tracked as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

### Browser popup lifecycle

Ephemeral `action.default_popup` unloads on focus loss in Firefox and Chrome — route `<input type="file">`, OS pickers, and window-switching flows to the persistent `manager/index.html` tab. Read `docs/agents/popup-lifecycle.md` whenever adding or modifying UI in `src/popup/`, file import/upload flows, or native pickers/dialogs.

## Workflow

- **Planning, specs, tickets & domain docs (Matt Pocock skills):** Track specs at `.scratch/<feature-slug>/spec.md`, implementation tickets at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, and domain decisions in `GLOSSARY.md` and `docs/adr/` (`grilling`, `to-spec`, `to-tickets`, `domain-modeling`, `code-review`).
- **Architecture, implementation, UI & verification (pstack skills):** Prefer `pstack-*` for overlapping coding and review workflows — `pstack-architect`, `pstack-typescript-best-practices`, `pstack-tdd` (over `tdd`), `pstack-unslop` (over `unslop`), `pstack-interrogate`, `pstack-create-verification-skill`, and `pstack-show-me-your-work`.
- **Separated Delivery & Review Pipeline (per ticket):**
  - **Role separation (2-tier, low-token):** The main execution model implements the ticket directly (no redundant `implementer` subagent overhead), while a dedicated read-only `reviewer` subagent (`EnableWriteTools: false`, never modifies code) audits the diff and produces a `BLOCKER` vs `NIT` report.
  - **Sequence:** `Implement (main execution model)` → `Script Gate (npm run check once)` → `Review (read-only reviewer: diff + changed files + ticket only)` → `Fix (main execution model, if BLOCKERs)` → `Re-review (reviewer)` → `Final Gate & Auto-commit`.
  - **Pass criteria & loop cap:** `0 BLOCKER` items = Review OK (`NIT` items do not block). Cap fix/re-review loops at **3 iterations**; escalate to the user if any `BLOCKER` remains after round 3.
  - **Final Gate (B-mode auto-commit, no redundant checks):** Mark completed `- [x]` criteria and `Status: resolved` in the ticket file, verify `dist/` build outputs exist (re-run `npm run build` only if files changed since last check), and create a clean per-ticket git commit (letting `.githooks/pre-commit` run `typecheck`, `lint`, and `test`).
  - **Context budget rules:**
    - Never read `docs/ui-preview.html` (human browser preview only, ~54KB); use `docs/ui-design.md` as the agent UI reference.
    - Restrict `reviewer` reads strictly to the target ticket file, `docs/ui-design.md` (when UI changed), `git diff`, and newly added/changed files — never re-read untouched codebase files.
    - Run `/compact` or open a fresh conversation between tickets so history does not accumulate.
- **Final check:** Cross-check the implementation against `.scratch/<feature-slug>/spec.md` and run the full verification suite before reporting completion.

## UI & Shared Code Rules

- **UI source of truth:** Always follow `docs/ui-design.md` for colors, layout, YouTube Dark/Light tokens, and interactions (`docs/ui-preview.html` is a human browser preview only — do not load it into agent context). Do not invent competing styles or purple/glow boilerplate.
- **Discuss UI with every new option/feature:** Whenever proposing or adding any new feature, filter, or option, always discuss and define its UI/settings placement and interaction with the user too.
- **Reuse before creating:** Follow `docs/architecture.md`. Before creating any utility, icon, CSS token, or DOM component, inspect the barrel catalogs (`src/domain/index.ts`, `src/shared/index.ts`, `src/ui/index.ts`) and reuse existing exports. Anything used across 2+ views belongs in `src/ui/`, `src/shared/`, or `src/domain/`, never duplicated inside `content/` or `popup/`.
- **Domain purity:** Keep `src/domain/` free of DOM/WebExtension globals (`document`, `window`, `browser`, `chrome`), enforced by `tests/architecture-boundary.test.ts`.


