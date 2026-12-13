# Premium UI Upgrade — Report (Phases 1–7)

> **Prompt**: [PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md](./PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md)
> **Decisions**: `DEC-354` … `DEC-360` in `.ai/DECISIONS.md`
> **Dates**: 2026-12-11 → 2026-12-12 · **State**: implemented, **uncommitted**, not deployed.
> No backend, database, API contract or permission changes in any phase.

---

## 1. What changed, by phase

| Phase | Area | Web | Mobile |
|---|---|---|---|
| 1 `DEC-354` | Foundation | Shared work-page components (`components/workspace-ui`), one status/priority colour map (`lib/ui/status-tokens.ts`), dependency-free query cache (`lib/data`), page-shaped loading skeletons | Shared status map (`design/statusTokens.ts`), cached screens show the last copy and refresh behind it, detail prefetch helper |
| 2 `DEC-355` | One task composer | "New task" is the only way in; **Fill with AI** / **Speak** inside the form; one draft fills the form (every field), several are reviewed in the same panel; separate AI dialogs removed | Same AI controls in the New task sheet; the AI mode no longer drops everything but title/description/priority/due; proof rules kept |
| 3 `DEC-356` | Tasks | Shared header/figures/filter bar, due-grouped list with new rows and quick add, month-based calendar (fixes missing tasks), per-column board, lazy heavy parts, drawer shows the task first | Rows prefetch the task on touch |
| 4 `DEC-357` | Projects | 2,049-line page split into a hook + 10 parts (page 193 lines), new project card, lazy views/tabs/dialogs | Health tags; "Add task" on a project |
| 5 `DEC-358` | Ideas | AI inside the New idea form (old composer removed), new idea card (votes lead), shared header/figures, lazy parts | Review wording matches web |
| 6 `DEC-359` | Departments | Real figures (incl. people in no department, which always read 0), new card with assign-task, lazy dialogs, parallel loading | More → Departments, task figures on rows, department screen with members and "Assign task" |
| 7 `DEC-360` | Polish & measure | Keyboard shortcuts, reduced motion for all transitions, readable status text in both themes, task form loaded on first use on every other page | — |

## 2. Loading: JavaScript each page downloads before it can show

Measured with `next build` on the same machine, before phase 1 and after phase 7 ("First Load JS").

| Page | Before | After | Change |
|---|---|---|---|
| `/tasks` | 351 kB | 228 kB | −35% |
| `/my-tasks` | 351 kB | 228 kB | −35% |
| `/tasks/[taskId]` | 326 kB | 227 kB | −30% |
| `/today` | 331 kB | 232 kB | −30% |
| `/upcoming` | 331 kB | 231 kB | −30% |
| `/overdue` | 327 kB | 228 kB | −30% |
| `/calendar` | 261 kB | 145 kB | −44% |
| `/inbox` | 328 kB | 229 kB | −30% |
| `/projects` | 176 kB | 171 kB | −3% |
| `/projects/[projectId]` | 380 kB | 217 kB | −43% |
| `/ideas` | 305 kB | 160 kB | −48% |
| `/departments` | 265 kB | 135 kB | −49% |
| `/departments/[departmentId]` | 338 kB | 143 kB | −58% |
| `/dashboard` | 386 kB | 334 kB | −13% |
| `/clients` | 249 kB | 176 kB | −29% |
| `/templates` | 247 kB | 133 kB | −46% |
| `/members` | 276 kB | 204 kB | −26% |

Other loading changes (not visible in those numbers):
- Lists and task lookups are cached per workspace: going back to a page shows the last result at once and refreshes it.
- Hovering a task row (web) or touching it (phone) starts loading that task.
- The task drawer shows the task as soon as it arrives; comments and activity fill in after. Saving no longer blanks it.
- The department page loads people in parallel instead of after everything else.
- The calendar loads the month on screen; the board loads each column on its own.

Not measured: real-world timings (first paint, CLS) on a signed-in session. The prompt's targets (< 300 ms warm, skeleton < 100 ms, CLS ≈ 0) were not timed.

## 3. Accessibility and quality

- **Text contrast (WCAG AA 4.5:1)**: the theme's status colours are tuned for fills; used as small text they measured 2.8–4.4:1 in light mode (amber 2.76, green 3.30, blue 4.33, red 4.39) and red 4.0:1 in dark. Phase 7 adds text shades (`--success-ink`, `--warning-ink`, `--destructive-ink`, `--info-ink`; Tailwind `text-*-ink`) used by every new component. Re-measured worst case: **4.88:1** (grey secondary text, dark); coloured text 5.3–7.1:1.
- **Reduced motion**: with "reduce motion" on, all transitions and the step-in animation are switched off (previously only pulse/spin).
- **Keyboard**: `/` focuses the page search (Tasks, Projects, Departments; Ideas already had it), `N` new task, `P` new project, `J`/`K` move between task rows and Enter opens. Shortcuts never fire while typing, with modifier keys, or while a dialog is open. Verified in the browser (J/K, N, `/`).
- **Focus**: row openers show a focus ring; hover-only controls are also reachable by keyboard (department "assign task" became an always-visible icon button).

## 4. Removed or deprecated

- `components/ideas/ai/AiIdeaComposer.tsx` — deleted (no users; replaced by AI inside the idea form). The deletion is not staged.
- `components/tasks/ai/AiTaskCreatorDialog.tsx` — now a thin deprecated wrapper over the task form; remove after one release.
- Projects page logic moved verbatim into `components/projects/hub/useProjectsHub.tsx`.

## 5. Verification (end of phase 7)

- Web: `tsc` clean; `npm test` **296/296**.
- Mobile (unchanged in phase 7): typecheck clean; `npx jest` **84 suites, 1,325 passed, 72 skipped**; ESLint 0 errors on touched files.
- Visual checks of every new component on temporary local pages with sample data, light and dark (pages deleted, `tsconfig.json` restored after each `next dev`/`next build`).
- **Web lint** cannot run: the project has no ESLint config.

## 5a. Signed-in walkthrough (2026-12-12)

Run on the code that was deployed (branch `feat/premium-ui` from `origin/main`), web dev server against a local backend and a throwaway test database (`task_management_premiumui_test`), test account with a fictitious 202-555 number and the dev test code.

Checked and working: Tasks (header, figures, `N` opens New task, manual create, quick add with Enter, tick complete moves the row to Done and updates figures, `J` + Enter opens the drawer, Board columns, Calendar month switching), Projects (`P` opens New project, create, card figures, project page and its lazy Tasks/People/Milestones tabs, Add task with the project preset, Table/Kanban/Timeline views), Ideas (New idea form, save, vote, idea drawer, Promote to Task → converted chip, List/Grid/Calendar views), Departments (real "not in a department" count, card assign-task creates a task counted on the card, department page, Change head dialog with people loaded), Today and Dashboard New task, dark mode.

Found and fixed during the walkthrough:
1. Projects Timeline view printed "/* TIMELINE VIEW */" (a comment carried into JSX by the page split).
2. Ideas header said "1 ideas · 1 votes" (plurals).
3. Page header buttons wrapped above the title on narrower screens.
4. The task drawer did not close with Esc (existing behaviour; now Esc closes it unless a dialog from inside it is open, and it is marked as a dialog so page shortcuts don't fire behind it).

Not checkable locally: Fill with AI / Speak (the local workspace has no AI provider; the form correctly hides the AI controls, confirmed from the context response). Existing behaviour noticed, not changed: the task form's project picker shows the project's icon name before the name; projects with the client portal on are labelled "Client".

## 6. Not done / not verified

1. No run of the AI fill (tasks or ideas) against a live AI provider, and no device run of the phone changes (covered by unit tests only).
2. Task detail drawer is still one 3.6k-line file (its data and heavy parts load on demand); shared `DetailPanel` / `InlineEdit` not built.
3. Board columns show the first 50 tasks each (no per-column "load more"); list due-grouping groups the current page of 50.
4. `ProjectPeopleTab.tsx` (1,829 lines) not split; projects table columns unchanged; project and department detail headers not redesigned.
5. Idea drawer section order and a Top/New/Trending feed view not done.
6. Department 4-week trend not built (no API data).
7. Prompt targets not timed (see §2).

## 7. Suggested next steps

1. Signed-in walkthrough on a test workspace (both platforms), including AI fill with a live provider.
2. Commit per phase using the file lists under `DEC-354`…`DEC-360` in `.ai/CURRENT_TASK.md` (the working tree also holds other sessions' uncommitted work).
3. Pick up §6 items 2–6 as their own pieces of work.
