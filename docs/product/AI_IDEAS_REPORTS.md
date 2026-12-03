# AI Ideas and AI Reports

AI help inside the existing Ideas module and Report Center, built on the [Intellix AI Engine](AI_ENGINE.md). Nothing
existing was replaced: every AI result is a suggestion that the person reviews, and saving, sharing, approving,
converting or generating still goes through the modules' own endpoints and permissions.

Status (2026-12-03): built and verified against a local OpenRouter stand-in (backend unit and PostgreSQL E2E tests,
web unit tests, production build, browser check). Not yet run against the real OpenRouter service (AI-001).

Code: backend `backend/src/modules/ideas/ai/`, `backend/src/modules/reports/ai/`; web `web-frontend/src/components/ideas/ai/`,
`web-frontend/src/components/reports/ai/`, `web-frontend/src/components/ai/AiParts.tsx`,
`web-frontend/src/components/settings/AiFeatureSettings.tsx`.

---

## 1. AI Ideas

### Where people find it

| Entry point | What it does |
| :--- | :--- |
| Ideas page, **Capture with AI** | Type rough thoughts or record/upload a voice note → AI structures them → the person edits every field → **Continue to idea form** opens the normal New Idea form prefilled. The person chooses the space there (Sketchpad, Open Floor, Team Room; the form starts on "Only me") and saves. Similar ideas already on the board are listed first (word match, no AI cost). |
| Idea panel, **AI** tab | Develop the idea, summarise its discussion, find similar ideas, plan tasks, draft a project proposal. |

### Structured idea

Title, summary, objective, expected benefits, category (matched to an existing category when possible), implementation
approach, estimated effort (XS under a day · S 1–3 days · M 1–2 weeks · L 2–6 weeks · XL over 6 weeks, with the reason),
risks, suggested next steps, priority, tags and open questions. It is saved as the idea's Markdown description with one
section per part, so no schema change was needed.

### Actions on an idea

Improve, Expand, Summarise, Brainstorm alternatives, Feasibility analysis (rated per dimension with assumptions, blockers
and questions), Generate action plan (phases, steps with owner roles and durations, milestones, success measures). An
optional focus note steers the answer. Each result offers **Copy**, **Regenerate** and, for people who may edit the
idea, **Keep in idea…** — a confirmation says exactly what changes (Improve replaces title and description, Expand
replaces the description, the others add a section) before the normal idea update runs. If the idea changed while the
answer was written, the panel says so.

### Discussion summary

Votes, comments, suggestions (open / accepted / declined), reactions and participants are **counted by the server**.
The AI reads the newest 120 comments and suggestions (each cut to 500 characters, numbered C1…) and returns a summary,
sentiment, themes, agreement, concerns, open questions and suggestions worth a look; each point cites the comments it
rests on, and the schema only allows the C-numbers that were sent. With no comments the AI is not called.

### Similar ideas

1. Free first pass on the server: weighted word overlap between the idea and up to 400 ideas **the person can see**
   (the same visibility rule as the board), top 12.
2. **Explain with AI** (optional, one request): the AI marks which candidates are duplicates, overlapping, related or
   complementary and says why. It only sees the candidates from step 1.

### Turning an idea into work

- **Plan tasks with AI** (needs the idea's promote right, approval satisfied, not yet converted): opens the existing AI
  Task Creator with an instruction built from the idea (no AI call to build it). A Sketchpad idea first asks the person
  to confirm its details may be shared through the tasks. The person reviews every draft and confirms creation; then
  `link-tasks` marks the idea Converted, links the first task as its primary task, names every task in the idea's
  history, copies attachments and notifies followers — the same finishing step as a manual conversion. Only the
  person's own tasks created in the last day can be linked.
- **Draft proposal**: name, summary, objectives, scope in/out, deliverables, milestones with weeks, risks with
  mitigations, success metrics, suggested departments (only real ones, by key) and duration. Editable; **Create project
  from proposal…** opens the normal project form prefilled (only for people with `project.create`).

### Ideas API (`/api/v1/workspaces/:workspaceId/ai/ideas`)

| Method & path | Rights | Feature key |
| :--- | :--- | :--- |
| `GET context` | `idea.read` | — (availability per feature, limits, categories) |
| `POST transcribe/upload` (multipart `file`) · `POST transcribe` (`audioBase64`) | `idea.create` | `ideas.ai_voice` |
| `POST structure` `{ text, outputLanguage?, regenerate? }` | `idea.create` | `ideas.ai_structure` |
| `POST actions` `{ action, ideaId \| draft, note?, regenerate? }` | can see the idea (or `idea.create` for a draft) | `ideas.ai_assist` |
| `POST similar` `{ ideaId \| draft, explain? }` | as above | `ideas.ai_similar` (only with `explain`) |
| `POST :ideaId/discussion-summary` | can see the idea | `ideas.ai_discussion` |
| `POST :ideaId/proposal` | can see the idea | `ideas.ai_proposal` |
| `GET :ideaId/task-plan` | promote right, approval satisfied | — |
| `POST :ideaId/link-tasks` `{ taskIds, confirmShare? }` | promote right, approval, share confirmation for private ideas | — |

Hidden ideas answer `404 IDEA_NOT_FOUND`, exactly like a missing idea, and no AI call is made.

---

## 2. AI Reports

### Where people find it

| Entry point | What it does |
| :--- | :--- |
| Report Center header, **Ask AI** | A request in plain words or by voice ("Overdue tasks by department for last month") → a report configuration checked by the server with the person's access → the same preview the builder shows, names it could not match, assumptions and warnings → **Review in builder** opens the normal builder at its review step. |
| Every report page (Overview, Workload, People, Departments, Projects, Time, Approvals, Recurring, Deadlines, My work), **AI insights** (collapsed) | Quick summary or Detailed analysis, optional comparison with the previous period and an optional focus. |
| Saved report viewer, **AI insights** | Insights from the report's own stored statistics, kept on the report for everyone who can open it. |
| Builder, Export & privacy, **Add AI insights** (PDF and Excel) | The generated file gets an "AI insights" section (PDF) or sheet (Excel); scheduled reports and delivered files carry it too. CSV files stay data only. |

### How accuracy is kept

1. **Figures come only from the Report Center's own queries** (`ReportInsightsService.view` for pages,
   `summary_data` for saved reports). Percentages, KPIs and period changes are calculated by the server.
2. The server turns them into a numbered fact sheet: `F7 Overview › Overdue = 3`, `F21 Change › Total tasks (now vs
   previous) = +8 (+25%)`. Quick analyses read headline figures and the trend; detailed ones add chart points and up
   to 8 rows × 4 numeric columns per page (at most 220 facts) — compact, never the database.
3. The AI writes words only. Every finding and recommendation must cite F-numbers; the JSON Schema allows only the
   numbers that were sent. Findings without valid evidence are dropped (and counted).
4. Numbers in the text that match no fact are listed as **unverified** next to the text (small counts 0–10 allowed).
5. With no data in scope the AI is not called ("There is no data for this period and scope yet…"); with fewer than 5
   tasks the answer says trends are unreliable.
6. The comparison period is the same length just before the current one, resolved by the normal period resolver;
   "All time" cannot be compared and says so.
7. Request → configuration: the model chooses from report types, period presets, date bases, status keys, priorities,
   kinds, groupings and formats, and from short keys for departments (D1…), people (M1…) and projects (P1…) the person
   can use. Columns outside the type's catalogue are left out with a warning. The result passes `parseReportConfig`
   and the normal access-checked preview; sharing is always Private until the person changes it. No SQL is ever
   generated and other workspaces are never in reach.

### Branding

Insights name the site configured by the Super Admin (`branding.appName`, from `ReportSummaryService.siteBranding`):
"AI insights by <site name>", and the same name in the PDF/Excel section. Nothing says "Intellix" unless that is the
configured site name.

### Reports API (`/api/v1/workspaces/:workspaceId/ai/reports`)

| Method & path | Rights | Feature key |
| :--- | :--- | :--- |
| `GET context` | report access | — (availability, pages, branding, limits) |
| `POST transcribe/upload` · `POST transcribe` | report access (not client portal) | `reports.ai_voice` |
| `POST build` `{ request }` | report access | `reports.ai_builder` |
| `POST analyze` `{ view, config, depth: quick\|detailed, compare?, focus?, regenerate? }` | the page's own access rule | `reports.ai_summary` (quick) · `reports.ai_analysis` (detailed) |
| `GET generated/:reportId/insights` | can open the report | — |
| `POST generated/:reportId/insights` `{ depth, regenerate? }` | can open the report, report completed | as `analyze` |

`config.output.aiInsights` (default false) asks report generation to add insights to the file. The AI call runs after
the database snapshot is closed; if it fails or AI is off, the report still completes and the reason is stored in
`generated_reports.ai_insights` (`{ status: 'FAILED', message }`).

---

## 3. Cost, limits and switches

- **Models**: each feature has its own key, so Super Admins and workspace admins can give the economical default model
  to `reports.ai_summary`, `ideas.ai_assist` etc. and a stronger model to `reports.ai_analysis` or `ideas.ai_proposal`
  through the engine's existing `featureModels` settings.
- **Caching**: answers are cached per workspace for identical input (same facts, same idea text, same settings) and
  served at no cost; **Regenerate** always asks again. Report facts carry no timestamp, so unchanged figures hit the
  cache. Similar-ideas ranking, discussion counts, task-plan instructions and empty-data answers never call the AI.
- **Feature switches** (new in the engine): `disabledFeatures` on the platform and on each workspace. A rule names a
  feature (`reports.ai_analysis`) or a group (`ideas`). Refusals are `403 AI_DISABLED` and are written to the ledger.
- **Daily limits** (new): `featureDailyLimits` (requests per member per UTC day) on the platform and each workspace;
  the lowest limit among the rules covering a feature applies, checked under the workspace budget lock. Refusal
  `429 AI_DAILY_LIMIT_REACHED`. Cache hits do not count.
- **Early refusal**: AI endpoints check availability before loading anything (`AiEngineService.assertAvailable`), so a
  person without `ai.use` gets `403 AI_FORBIDDEN` even when no model would have been called.
- **Settings screen**: Settings → **AI features** (workspace owners and admins): switch the AI Task Creator, AI Ideas and
  AI Reports or single features on and off, set per-person daily limits, see this month's spend against the budget and
  the last 30 days of requests and cost per feature. `GET /workspaces/:id/ai` now returns `featureGroups`.
- Every AI request is metered in the engine ledger with tokens, actual cost, model, cache and fallback.

---

## 4. Tests

- `backend/test/unit/ai-ideas-reports.spec.ts` (17): feature rules and limits, idea schemas and templates, structured
  idea cleaning and Markdown, feasibility bounds, discussion counts and comment-key mapping, similarity ranking,
  proposal departments, fact sheet and computed changes, grounding (dropped findings, unverified numbers, file block),
  number reading, previous period in local dates, request → configuration accepted by `parseReportConfig`.
- `backend/test/e2e/ai-ideas-reports.e2e-spec.ts` (14, PostgreSQL `task_management_ai_insights_test`, OpenRouter
  stand-in): availability, voice and structure without saving, actions per space and permission (Sketchpad and Team Room
  invisible to others, no AI call), discussion counts and real comment ids, similar ideas never including hidden ones,
  proposal with real departments, conversion only with approval, share confirmation and own recent tasks, feature
  switch and daily limit, request → validated configuration with unknown columns dropped, insights grounded in the
  page's figures with cache and regenerate, comparison with computed change and the detailed feature, no AI call
  without data, viewer and cross-workspace refusal, AI insights in a generated XLSX file and on the report, and a report
  that completes when AI is switched off.
- `web-frontend/tests/unit/ai-ideas-reports.test.ts` (5): description and proposal composition, what saving a result
  does, copy text for plans, feasibility and insights.
