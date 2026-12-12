# Premium UI Upgrade — Tasks, Ideas, Projects & Departments (Web + Mobile)

> **Type**: Master execution prompt. Hand this whole file to the implementing agent.
> **Written**: 2026-12-11, from a read-only analysis of `feat/mobile-app`.
> **Scope**: `web-frontend/` and `mobile-frontend/` for four modules, a single unified task composer (manual + AI in one place), and loading performance. Backend changes only where a listed gap needs one.

---

## Part I — What exists today (verified)

### 1. Size and shape of the screens

| Module | Web (entry → main code) | Mobile (entry → main code) |
|---|---|---|
| Tasks | `app/tasks/page.tsx` (14 lines) → `components/tasks/WorkspaceTasksHub.tsx` **1,880 lines**; `TaskDetailDrawer.tsx` **3,668 lines**; `AdvancedAddTaskModal.tsx` **4,443 lines** | `features/tasks/views/TasksHomeScreen.tsx` (366), `detail/TaskDetailScreen.tsx` (959), `editor/CreateTaskSheet.tsx` (869) |
| Ideas | `app/ideas/page.tsx` (622) + `components/ideas/*` (IdeaBoard, IdeaCard, IdeaDrawer, IdeaAiPanel, AiIdeaComposer…) | `features/ideas/screens/IdeasHomeScreen.tsx` (501), `IdeaDetailScreen.tsx` (615), `IdeaConvertScreen.tsx`, `QuickIdeaCaptureSheet.tsx`, `IdeaAiEnhanceSheet.tsx` |
| Projects | `app/projects/page.tsx` **2,049 lines** (list, filters, templates, modals inline); `app/projects/[projectId]/page.tsx` (1,321) + 10 tab components; `ProjectPeopleTab.tsx` 1,829 | `ProjectsHomeScreen.tsx` (606), `ProjectDetailScreen.tsx` (281) + 7 tabs |
| Departments | `app/departments/page.tsx` (451), `[departmentId]/page.tsx` (922), `DepartmentCard.tsx`, `DepartmentModals.tsx` | **No list screen.** Only `features/directory/screens/DetailScreens.tsx → DepartmentDetailScreen` (whole file 197 lines, shared with Person/Team) reachable from More |

### 2. Task creation is split into several parallel paths

**Web**
- `WorkspaceTasksHub.tsx:1024-1036` shows **two buttons side by side**: "Create with AI" (opens `AiTaskCreatorDialog`) and "New task" (opens `AdvancedAddTaskModal`).
- `AdvancedAddTaskModal.tsx:1795-1858` has its own "Create with AI" button that opens `AiTaskCreatorDialog` **as a second dialog stacked on the first**; whatever the person typed in title/description is passed as `initialInstruction`, then the manual form is closed if AI created tasks.
- `AppShell.tsx:15-16,144-152` mounts both `QuickCreateTaskModal` (a thin wrapper around `AdvancedAddTaskModal`) and a separate global `AiTaskCreatorDialog`.
- `AiTaskCreatorDialog.tsx` (588 lines) runs its own compose → review → confirm → done flow with `AiDraftEditor.tsx` (679 lines): a second editor for the same task fields that the manual form already edits.
- About a dozen pages import one or the other directly (today, upcoming, overdue, calendar, inbox, clients, templates, departments, department detail, member drawer, dashboard quick actions, idea promote, idea AI panel).

**Mobile**
- `CreateTaskSheet.tsx:104,534-570` has a `Manual | AI text | Voice` segmented control. The AI path (`handleDraftWithAi`, lines 445-475) **only reads `drafts[0]` and only copies title, description, priority and due date**. Assignees, project, department, checklist, subtasks, tags, estimate, recurrence, custom fields and proof rules from the draft are dropped, and any extra drafts are silently lost.
- A separate full screen `features/ai/screens/AiTaskCreatorScreen.tsx` (608 lines) is reachable from the Tasks "…" menu (`TasksHomeScreen.tsx:156`), the More hub (`moreHub.ts:88`), deep links (`targetRoutes.ts:100`) and two stacks in `TenantNavigator.tsx:193,351`.

The result: two ways in, two editors, two validation paths, and on mobile a lossy AI mode.

### 3. Loading and data fetching

- **Web has no query cache.** `grep useQuery|useSWR` → 0 files. Every page fetches in `useEffect`, keeps results in local `useState`, and refetches from scratch on every visit (e.g. `projects/page.tsx:263` loads projects + summary + all members + all departments; `departments/[departmentId]/page.tsx:94` loads 5 endpoints, then a 6th sequentially at line 116).
- **Only one route-level `loading.tsx`** (`app/loading.tsx`, a full-page loader). Tasks, Ideas, Projects and Departments have no skeleton that matches their own layout, so the page jumps from a generic loader to the real layout.
- Huge client components (4,443 / 3,668 / 2,049 lines) ship in the first bundle of their route. `AppShell` already uses `next/dynamic` for the creator dialogs; the drawers, tabs, board and calendar views do not.
- Task list: page size 50 with offset paging in list/table, but **Board and Calendar request 200 rows at once** (`WorkspaceTasksHub.tsx:411`), no virtualization.
- Mobile has a scoped in-memory cache (`api/scoped.ts`, cleared on scope change) and FlatList on home screens. There is no stale-while-revalidate across screens, no prefetch on press-in, and no list tuning (`getItemLayout`, `windowSize`, memoized rows) checked.

### 4. Design system already in place (do not reinvent)

- Web tokens: `web-frontend/src/app/globals.css` (`--canvas`, `--surface`, `--surface-elevated`, `--muted-foreground`, `--ease-out`, light/dark), primitives in `components/ui/` (Button, Card, Dialog, Badge, Avatar, Skeleton, Tooltip, EmptyIllustration).
- Mobile tokens/components: `src/design/theme`, `src/design/components/*`, `RecordCard`, `ProgressBar compact`, `ScreenState`, `Segmented`, `ActionMenuSheet`. Rules in `.ai/MOBILE_DESIGN_SYSTEM.md`, `.ai/MOBILE_COMPONENT_STANDARDS.md`, `.ai/MOBILE_DESIGN_QA.md` (no hex literals, no RN `Text` imports, no glyph icons).
- Docs: `docs/design/DESIGN_SYSTEM.md`, `DESIGN_TOKENS.md`, `WEB_UX_GUIDELINES.md`, `MOBILE_UX_GUIDELINES.md`.
- `DEC-347` already redesigned mobile Projects/Approvals/Ideas (QA 94/100). Build on it; do not redo it.

---

## Part II — The prompt

> Copy everything from here to the end into the implementing agent.

---

You are a senior product designer and staff engineer working in the IntellixBot Task Management System monorepo. Your job is to make **Tasks, Ideas, Projects and Departments** feel like a premium, fast, calm product on **both web (Next.js 14, Tailwind) and mobile (React Native 0.76)**, to replace the split task-creation flows with **one composer where AI and manual entry live together**, and to make these screens load fast.

### 0. Ground rules (non-negotiable)

1. Read first, in this order: `AGENTS.md`, `PROJECT.md`, `.ai/MEMORY.md`, `.ai/CONTEXT.md`, `.ai/RULES.md`, `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/HANDOFF.md`, `docs/design/*`, `.ai/MOBILE_DESIGN_SYSTEM.md`, `.ai/MOBILE_COMPONENT_STANDARDS.md`, `.ai/MOBILE_DESIGN_QA.md`, and Part I of this file.
2. **Server-authoritative.** The UI never decides permissions, tenancy or validity. Keep every capability check (`canCreateTask`, `useCapability('ai.tasks')`, RBAC module switches) exactly as strict as today. AI-created tasks keep going through the normal task service (approvals, notifications, audit, idempotency key).
3. **No data loss, no destructive commands.** No schema changes are expected. If one turns out to be needed, it must be additive and follow the deploy rule in `AGENTS.md §4` (never reset data, `prisma migrate deploy` only).
4. **No silent tech adoption.** Anything not already in `package.json` (for example `@tanstack/react-query`, `@tanstack/react-virtual`, `@shopify/flash-list`, `framer-motion`) must be written up as `PROPOSED` in `.ai/DECISIONS.md` with the reason and bundle cost, and must wait for owner approval. Section 5 gives a path that works without new libraries; use it unless approval arrives.
5. **Tokens only.** No hex/rgb literals in components on either platform. Use the existing CSS variables and mobile theme tokens; add new tokens to the token files if needed and document them in `docs/design/DESIGN_TOKENS.md`.
6. **Strict TypeScript**, no new `any`. RFC 7807 errors shown as human sentences. Contracts in `contracts/api/` stay the source of truth; regenerate `mobile-frontend/src/api/generated/openapi.ts` if any contract changes.
7. **Don't break working features.** Every action that exists today (bulk edit, saved views, board drag, calendar, templates, evidence rules, custom fields, voice, recurrence, location, proof, idea convert/promote, project lifecycle, department reports) must still exist and work after the redesign.
8. Work in the phases of section 7. Finish, verify and record each phase before starting the next.

### 1. Design direction: "Quiet premium"

Premium here means **restraint, precision and speed**, not decoration. Think Linear, Things, Height, Notion — not a template marketplace.

**Do**
- One accent colour (the existing primary), used for the single most important action and the current selection. Everything else is neutral greys from the tokens.
- A strict 4-pt spacing scale (4/8/12/16/24/32/48). Equal padding in every card of a list. Align everything to a shared left edge.
- Typography carries the hierarchy: page title 20–24 semibold, section title 14–15 semibold, body 13–14, meta 12 `--muted-foreground`. Tabular numbers for counts, dates and percentages.
- Hairline borders (`--border`) and at most one soft shadow level for floating surfaces (drawer, popover, sheet). Cards in lists use border, not shadow.
- Status and priority shown as small dot + word or a quiet tinted pill, with consistent colours across all four modules and both platforms (define them once: see §2).
- Motion: 120–200 ms, `--ease-out`, only for things that change place (drawer in, row completes, card moves column, sheet opens). Respect `prefers-reduced-motion` / `AccessibilityInfo.isReduceMotionEnabled`.
- Every number on a page header is also a filter (already true for Tasks stats; extend to the other three).
- Real empty states that say what this place is for and give one button to start, using the existing `EmptyIllustration` (web) / `ScreenState` (mobile).
- Keyboard first on web: `N` new task, `I` new idea, `P` new project, `/` search, `J/K` move, `Enter` open, `Esc` close, `⌘/Ctrl+Enter` submit. Show the hint in tooltips.

**Don't** (these read as "AI-generated UI" and are banned)
- Purple/blue gradients, gradient text, glows, glassmorphism blobs, pulsing dots, sparkles on every AI control, emoji as labels, "New ✨" badges, ALL-CAPS tracked labels everywhere, random rounded radii, heavy drop shadows on every card, centred hero banners on work pages.
- AI gets **one** small consistent mark (the existing `Wand2` on web / `sparkles` icon on mobile) used only where AI actually acts.

### 2. Shared foundation (build first, use everywhere)

Create a small set of shared pieces so the four modules look like one product. Put web pieces in `web-frontend/src/components/workspace-ui/` and mobile pieces in `mobile-frontend/src/design/components/` (extend what exists; don't duplicate `RecordCard`, `ProgressBar`, `ScreenState`, `Segmented`).

1. **`PageHeader`** — title, one-line context (workspace · count), right side: search, view switcher, one primary action. Collapses into a compact sticky bar on scroll (web) / large-title → small-title (mobile).
2. **`StatStrip`** — 3–5 clickable figures that act as filters, with selected state. Same component for Tasks (Open/Overdue/Due today/Done this week), Projects (Active/At risk/Overdue/Completed), Ideas (New/In review/Approved/Converted), Departments (Members/Open tasks/Overdue/Completion %).
3. **`FilterBar`** — search + filter chips + "More filters" drawer + saved views, same behaviour on all four pages; active filters shown as removable chips; state kept in the URL on web (`?status=…`) so links and back button work.
4. **`ViewSwitcher`** — List / Board / Table / Calendar / Timeline, only the ones the module supports; remembers the last choice per module per workspace.
5. **Status & priority system** — one map, e.g. `lib/ui/status-tokens.ts` (web) and `design/statusTokens.ts` (mobile), consumed by tasks, projects, ideas and department widgets. Same names, same colours, both themes.
6. **`EntityRow` / `EntityCard`** — dense row for lists/tables and a card for boards/grids, with slots: leading (checkbox/emblem/avatar), title, meta line, trailing (assignees stack, due, progress, status). Hover reveals quick actions on web; swipe actions on mobile (complete, assign, snooze for tasks; vote/convert for ideas).
7. **`DetailPanel`** — right-side drawer on web with a fixed header (title, key, status, primary actions), tabbed body, and a sticky activity/comment composer; full-screen screen on mobile with the same tab order. Deep-linkable (`/tasks/[taskId]`, `/projects/[projectId]`, …).
8. **Skeletons** — layout-matching skeletons for each page and each panel (see §5).
9. **`AvatarStack`, `DueLabel`** (relative, turns warning/danger by rule), **`ProgressRing/Bar`**, **`InlineEdit`** (click title/date/assignee to edit in place, optimistic, rolls back on server error).

### 3. Page-by-page specification

Apply to **web and mobile** unless marked.

#### 3.1 Tasks
- **Home**: `PageHeader` with one "New task" button (see §4 — there is no separate AI button any more). `StatStrip`. Scope tabs (My tasks / Team / All, as permitted). `FilterBar`. Views: List (grouped: Overdue, Today, This week, Later, No date), Board (by status, drag between columns, column counts and WIP hint), Table (web: sticky header, resizable columns, column picker, inline edit), Calendar (web; mobile = agenda list).
- **Rows**: checkbox to complete with a short strike-through + fade, priority dot, title, project chip, `DueLabel`, `AvatarStack`, small icons for checklist progress (3/5), attachments, comments, proof required. Overdue rows get a thin left accent, not a red background.
- **Bulk**: selecting rows shows a floating action bar (assign, status, due, priority, move, archive, delete). Mobile keeps `BulkSelection` but restyles it as a bottom bar.
- **Detail**: split `TaskDetailDrawer.tsx` (3,668 lines) into sections loaded on demand: Header, Overview (description, fields, schedule), Checklist & subtasks, Files & proof, Location, Time, Activity/comments. Only Header + Overview load first. Mobile `TaskDetailScreen` mirrors the same order.
- **Quick add row** at the top of each List group and Board column: type a title, press Enter, task is created in that group's status/date with defaults; `Tab` opens the full composer pre-filled.

#### 3.2 Ideas
- **Home**: toggle between **Board** (stages as columns, drag to move, vote count prominent) and **Feed** (ranked list: Top / New / Trending). `StatStrip` as above.
- **Idea card**: title, two-line summary, author avatar + time, stage pill, vote button with count (optimistic), comment count, tags; converted ideas show a link chip to the created project/tasks.
- **Capture**: a single "New idea" composer with the same AI-inside pattern as tasks (§4): type freely, optional "Improve with AI" that rewrites in place with per-field undo. Reuse `AiIdeaComposer` / `IdeaAiEnhanceSheet` logic, not their separate entry points.
- **Detail**: problem → proposal → impact → discussion → decision history. A clear "Convert" action that opens the task composer (or project form) pre-filled, keeping `PromoteIdea` / `IdeaConvertScreen` server flows.

#### 3.3 Projects
- **Break up `app/projects/page.tsx` (2,049 lines)** into `ProjectsHeader`, `ProjectsFilters`, `ProjectsGrid`, `ProjectsTable`, `ProjectTemplatesSheet`, modals — page file under ~250 lines.
- **Home**: Grid (cards) and Table views. Card: `ProjectEmblem`, name, client/department, status + health (On track / At risk / Off track from server data, not computed client-side), progress bar with % tasks done, next milestone + date, `AvatarStack`, due date. Table adds owner, budget/time if permitted, last activity.
- **Detail**: hero header (emblem, name, status, health, progress, dates, members, primary action "Add task"), then tabs: Overview, Tasks (sections/list/board), Milestones (timeline), People, Files, Discussion, Activity & reports, Settings. Load each tab's code and data only when it is opened. Keep `ProjectPeopleTab` behaviour but split it (1,829 lines).
- Mobile: keep `DEC-347` structure, apply shared `StatStrip`, health pill, and skeletons; make "Add task" open the unified composer with `projectId` preset.

#### 3.4 Departments
- **Web home**: grid of department cards — name, head (avatar), member count, open/overdue tasks, completion % this month, a 4-week mini trend (use the existing data from `department` reports; if not exposed, add a lightweight read endpoint, documented in OpenAPI). Table view for large orgs. Clicking a figure filters into Tasks.
- **Web detail** (`[departmentId]/page.tsx`, 922 lines → split): header (name, head, members, primary "Assign task to department"), tabs: Overview (KPIs, workload by member, overdue list), Members, Tasks, Activity, Reports. Fix the sequential fetch at line 116 (run it in parallel with the others or load it only when the Members tab/assign flow needs it).
- **Mobile (new)**: add a **Departments list screen** under More (capability-gated the same way the web page is), restyle `DepartmentDetailScreen` into its own file with header, KPIs, members, tasks — and an "Assign task" button that opens the unified composer with `departmentId` preset. Register routes in `navigation/types.ts`, `TenantNavigator.tsx`, `moreHub.ts`, `targetRoutes.ts`.

### 4. One task composer: manual and AI together

**Goal**: there is exactly **one** way to create a task, everywhere, on both platforms. AI is a tool **inside** that composer, not a different door.

#### 4.1 Behaviour
1. Every "New task", "+ Add task", quick action, keyboard `N`, command palette, idea convert, department/project/member/client "assign task" opens the **same** composer (`TaskComposer`), with context preset (project, department, assignee, client, date, template, source module/record).
2. Top of the composer is one large input: **"What needs doing?"** with placeholder hint "Type a title, or describe the work and press ✦ to let AI fill it in". Beside it: mic button (voice), ✦ "Fill with AI" button, template picker.
3. **Manual path**: the person types a title and fills fields below as today. Nothing AI happens unless they ask.
4. **AI path, same screen**: the person writes or says a sentence and presses ✦ (or `⌘/Ctrl+J`). The server drafts. Then:
   - **One task detected** → the fields **below in the same form** are filled: title, description, objectives/deliverables/acceptance criteria, assignees, project, department, priority, type, start/due date and time, estimate, labels and new tags, checklist, subtasks, dependencies, recurrence, custom fields, proof rules. Each AI-filled field shows a small marker; hovering/long-pressing shows "Filled by AI · Undo". Warnings from the draft (`DraftWarning`) appear next to the field they concern.
   - **Several tasks detected** → the composer shows a compact stack "AI found 3 tasks" above the form; each item is a collapsed card; selecting one loads it into the same form for editing; checkboxes choose which to create; one "Create 3 tasks" button. No second dialog.
   - The person can edit anything, press ✦ again on a changed sentence to regenerate (keeping fields they edited by hand unless they choose "Replace all"), or switch a single field back.
5. Creating: single task → normal create endpoint. Multiple AI tasks → existing AI create endpoint with the idempotency key, so retries never duplicate. Approvals, notifications, audit unchanged.
6. Edit mode uses the same component without the AI create stack (an "Improve description with AI" action may stay).
7. If AI is not allowed for this person/workspace (capability, plan, wallet), the ✦ and mic controls are **hidden**, not disabled-with-error; the composer is simply a manual form.
8. Failure states: AI timeout/offline/quota show one inline sentence under the input with "Try again"; the form keeps whatever the person typed.

#### 4.2 Web implementation
- Build `components/tasks/composer/` (`TaskComposer.tsx`, `ComposerInput.tsx`, `AiDraftStack.tsx`, `useComposerState.ts`, `draftToForm.ts`, `fieldOrigin.ts`) by **extracting** from `AdvancedAddTaskModal.tsx` (form sections, validation, custom fields, evidence rules) and `AiTaskCreatorDialog.tsx` / `AiDraftEditor.tsx` / `lib/tasks/ai-task-creator.ts` (draft calls, warnings, idempotency, voice). Delete the duplicated editor logic once moved; target: no file in `composer/` over ~600 lines.
- Lazy-load heavy sections (location map, evidence rules editor, field builder, voice recorder) with `next/dynamic`.
- Replace the two buttons in `WorkspaceTasksHub.tsx:1024-1036` with one "New task" button. Remove the stacked `AiTaskCreatorDialog` from `AdvancedAddTaskModal`. In `AppShell.tsx` keep one dynamic composer; any "open AI creator" trigger opens the composer with the AI input focused.
- Update every importer listed in Part I §2 to use `TaskComposer` (keep `QuickCreateTaskModal` / `AdvancedAddTaskModal` exports as thin re-exports for one release so nothing breaks, marked deprecated).

#### 4.3 Mobile implementation
- Turn `features/tasks/editor/CreateTaskSheet.tsx` into the single `TaskComposerSheet` with the same input-first layout. Replace the `Manual | AI text | Voice` segmented control with the input + mic + ✦ pattern.
- **Fix the lossy mapping**: write `draftToForm` that maps **every** field of the draft (see `TaskDraft`) into the sheet state, and supports multiple drafts with the stacked review from §4.1. Reuse `AiDraftCard`, `VoiceCaptureBar`, `createAiTasks`, `draftValidator` from `features/ai/`.
- `AiTaskCreator` route (`TenantNavigator.tsx:193,351`, `moreHub.ts:88`, `targetRoutes.ts:100`, Tasks menu `TasksHomeScreen.tsx:156`) now opens the composer with AI focused; keep the route name so old deep links and notifications still land. Idea-to-tasks (`ideaId` + `confirmShare` → `linkIdeaAiTasks`) must keep working through the composer.
- Add a floating "New task" button on Tasks home (and the project/department detail screens) instead of hiding creation in the "…" menu.

### 5. Loading and performance

Targets (measure before and after, write numbers in the report):
- Web: route change to first meaningful paint of these four pages **< 300 ms on a warm cache**, skeleton visible **< 100 ms**, no layout shift when data arrives (CLS ≈ 0), route JS for `/tasks` and `/projects` reduced by **≥ 30 %** (use `next build` output).
- Mobile: Tasks/Projects/Ideas home show cached content instantly on revisit, then refresh; list scroll stays at 60 fps on 500 tasks; detail opens in < 300 ms when prefetched.

**Web**
1. **Data layer**: introduce one small shared fetch cache — either `@tanstack/react-query` (write as `PROPOSED` first) or, without new libraries, a typed `useWorkspaceQuery(key, fetcher, {staleTime})` hook in `lib/data/` with: in-memory cache keyed by workspace + params, request de-duplication, stale-while-revalidate, `invalidate(prefix)` after mutations, cleared on workspace switch. Move the four pages to it.
2. **Shared reference data** (members, departments, projects list, labels, custom fields) loaded once per workspace and reused by pages and the composer, instead of each page and modal re-requesting them.
3. **Per-route `loading.tsx`** for `tasks`, `ideas`, `projects`, `projects/[projectId]`, `departments`, `departments/[departmentId]` with skeletons that match the final layout exactly.
4. **Code-split**: `next/dynamic` for drawers, detail tabs, board, calendar, table, composer sections, charts. Only the active view's code loads.
5. **Lists**: keep 50 per page for list/table; Board and Calendar load per column / per visible date range instead of 200 rows at once. Virtualize lists over ~100 rows (`@tanstack/react-virtual` as `PROPOSED`, or a simple windowed list in `components/workspace-ui/`).
6. **Optimistic updates** for complete, status change, drag, vote, assign, inline edits — roll back with a toast on server error.
7. **Prefetch** on hover/focus of a row or card (detail data) and of nav links (`router.prefetch`).
8. Parallelize remaining sequential requests (e.g. `departments/[departmentId]/page.tsx:116`).
9. Check server responses: list endpoints return only the fields the row needs; if a list endpoint returns full task bodies, add a `fields=summary` option in the backend (contract updated) rather than trimming client-side.

**Mobile**
1. Extend `api/scoped.ts` with stale-while-revalidate (show cached data, refresh in background), per-key `staleTime`, and prefetch helpers; keep the existing clear-on-scope-change behaviour.
2. Prefetch detail on `onPressIn` for task/project/idea rows.
3. FlatList tuning on all four home screens: memoized row components, stable `keyExtractor`, `getItemLayout` where rows are fixed height, `initialNumToRender`/`windowSize`/`removeClippedSubviews` tuned. (`@shopify/flash-list` only as `PROPOSED`.)
4. Skeleton rows that match `RecordCard`/`TaskRowItem` instead of spinners; pull-to-refresh keeps content visible.
5. Optimistic complete/vote/status with rollback.
6. Lazy-mount detail tabs (render a tab's content only after first visit).

### 6. Accessibility and quality bar

- WCAG 2.2 AA contrast in light and dark; focus rings visible; every icon button has a label; drag-and-drop has a keyboard / menu alternative ("Move to…").
- Hit targets ≥ 44 pt on mobile; Dynamic Type / font scaling does not clip.
- Screen readers announce created/updated/failed results (`aria-live` / `accessibilityLiveRegion`).
- Responsive web: 360, 768, 1024, 1440 widths all usable; drawer becomes full-screen under 768.
- Mobile QA must pass the `.ai/MOBILE_DESIGN_QA.md` checklist (no hex, no RN `Text`, no glyph icons) and score ≥ 95/100.

### 7. Phases

Each phase ends with typecheck, lint, unit tests, a browser/simulator check, and the memory updates in `AGENTS.md` Step 3.

1. **Foundation** — shared components (§2), status/priority tokens, data cache hook (§5 web 1–2, mobile 1), per-route skeletons. No visual change to pages yet except skeletons.
2. **Unified composer** — web + mobile (§4). Remove the duplicate entry points. Tests: manual create, AI single draft fills **all** fields, multi-draft create with idempotency (double click creates once), AI hidden when capability denied, idea → tasks still links, edit mode unchanged.
3. **Tasks** pages (§3.1) + list performance (§5).
4. **Projects** (§3.3), including breaking up the 2,049-line page.
5. **Ideas** (§3.2).
6. **Departments** (§3.4), including the new mobile list screen.
7. **Polish & measure** — keyboard shortcuts, motion, empty states, dark mode pass, before/after performance numbers, screenshots of every page in light/dark on web (1440 and 390 wide) and mobile.

### 8. Verification you must run

- `web-frontend`: `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` (record route sizes before/after).
- `mobile-frontend`: `npm run typecheck`, `npm run lint`, `npm test`; design QA greps from `.ai/MOBILE_DESIGN_QA.md`.
- `backend` (only if touched): unit + e2e for the touched module; `contracts/api/openapi.json` re-exported; mobile client regenerated.
- Manual: open each page signed in (see the signed-in preview recipes in memory/docs), create a task manually, with AI (one and many), by voice, from a project, a department, an idea; complete, drag, bulk edit; switch workspace and confirm nothing from the old workspace shows.

### 9. Deliverables

1. Code for phases 1–7.
2. `docs/audits/PREMIUM_UI_UPGRADE_REPORT.md`: what changed per module and platform, screenshots, before/after performance table, removed/deprecated components, any `PROPOSED` libraries and their status.
3. `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/DECISIONS.md` (new DEC for the unified composer and the data cache), `.ai/KNOWN_ISSUES.md`, `.ai/NEXT_STEPS.md`, `.ai/HANDOFF.md`, `CHANGELOG.md` updated.
4. Nothing deployed and nothing pushed unless the owner asks; when they do, follow `AGENTS.md §4`.
