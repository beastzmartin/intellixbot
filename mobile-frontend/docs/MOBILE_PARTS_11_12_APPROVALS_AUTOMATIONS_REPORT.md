# Mobile Parts 11 & 12 — Approvals & Automations

Date: 2026-12-18. Uncommitted, not pushed, not deployed, **not run on any device** (no Android SDK,
Xcode or CocoaPods here). No backend, schema or migration change.

## Scope decision carried forward
The brief asks for native visual canvas builders for approval workflows and automations. The owner
removed the canvas Automation Studio on 2026-12-07 (DEC-300) and replaced it with **Quick Rules**, a
When → If → Then form (DEC-301/302). This pass therefore adds no canvas; rule and workflow authoring stays
in the existing Web forms, and mobile covers decisions, monitoring and on/off control.

## Part 11 — Approvals

### Already working on mobile (verified, unchanged)
Inbox with filters, detail with stage timeline, decisions, bulk decisions, comments, attachments,
resubmit, withdraw, cancel, delegate, reassign, escalate, override, resolve approvers, retry actions,
delegations list/remove, task approval submit/section, attendance unified approvals, approval dashboard
counts and approval permissions.

### Added
- **Approval reports** (A14): Summary, Overdue, Pending, Approvers, Turnaround, Departments, Rework,
  Escalations over 30 days / 90 days / all time, from `approval-reports/{key}` (server checks
  `approval_report.view` and limits rows to approvals the viewer can see). Rows are cards, not a desktop
  table; figures the server could not compute show "—", not 0; truncation and the 50-row display limit
  are stated; CSV export stays on Web.

### Web only (by design)
Rule/workflow authoring, conditions, templates, versioning/publication, simulation, approval settings.

## Part 12 — Automations (Quick Rules)

### Runtime verified (B19), unchanged
- Module entitlements and workspace state are rechecked when an event is matched and again at execution
  (`automation-runtime.service.ts`).
- Runs are claimed with a single SQL `UPDATE … RETURNING` that also reclaims expired leases; a worker only
  finishes runs it holds the lease for.

### Added
- **Automations screen** (More → Insights): plan usage (rules, rules on, runs this month against limits),
  status filters (All, On, Paused, Draft, Needs attention), debounced search, rule sheet with trigger and
  actions, error reason, next scheduled run, the latest 20 live runs (status, version, duration), and
  **Switch on** (confirmed; notes plan usage and wallet charges) / **Pause**. Drafts are published from
  the Web editor. Gated by `automation.read` / `automation.history` / `automation.activate`; server
  re-checks every call; nothing is priced in the app.

### Fixed
- Feature registry described the removed canvas ("Node/rule graph editor"); now describes Quick Rules.

## Tests
| Suite | Result |
| --- | --- |
| Mobile new `mobile-p1112-approvals-automations.test.tsx` | 8/8 |
| Mobile full suite | 105 suites, 1,496 tests passed, 0 failed (the earlier dashboard failure from another writer is fixed now) |
| Mobile tsc / ESLint errors / permission drift | 0 / 0 / OK |
| Backend | not run (no backend change) |
| Android / iOS builds, devices | not run |

## Remaining
1. Device QA.
2. If the owner wants rule editing on phones: a Quick Rules form on mobile (schema-driven from
   `automations/catalog` + `options`), still no canvas.
3. Approval rule authoring on mobile (Web only today).
