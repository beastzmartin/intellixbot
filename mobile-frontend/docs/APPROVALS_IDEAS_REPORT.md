# Mobile Approvals & Ideas redesign — implementation report (2026-12-04)

Branch `feat/mobile-app`, not committed. No backend, web, business-rule, authorization or dependency change.

## What changed
- **Approvals inbox**: Needs review / My requests / History plus the web's other views in a filter sheet; server search, sort, filters (priority, status, submitted window, project, person) and paging; server count on the segment and the tab badge.
- **Review screen**: held change (Before/After), description, details, linked task, checklist, submissions, attachments, levels, decisions, comments, history; bottom bar from the server's `actions` flags only.
- **Actions**: one confirmation sheet each; required notes and review checklist checked before sending and enforced by the server.
- **Ideas**: compact list (All / Mine / In review / Trending, filters, search), full detail with review, discussion (comments, suggestions, replies, reactions), history, files and a single actions menu.
- **Safety**: approval decisions are no longer queued offline; a lost connection or 5xx is reported as "result unknown"; 409/403/404 refetch; a failed reload keeps the last copy marked stale (dropped when access is lost).

## Feature parity (web → mobile)
| Area | Web | Mobile | Note |
|---|---|---|---|
| Inbox views (11) | yes | yes | Three as segments, the rest in the filter sheet |
| Search, sort, paging | yes | yes | Server-backed |
| Filters: priority, status, project, person, date | yes | yes | Date is 7 / 30 days, not a free range |
| Filters: department, level; saved filters | yes | no | |
| Bulk approve | yes | no | Review one at a time on the phone |
| Approve, reject, request changes | yes | yes | |
| Request proof, delegate, reassign, escalate, override (approve), withdraw, cancel, resubmit, retry approvers / actions | yes | yes | Shown only when the server flags them |
| Review comment | yes | yes | |
| Upload a review file | yes | no | No approved file picker (DEC-132) |
| Attachment preview | image, video, audio, PDF | image | Others: "Open on web" |
| Custom fields, checklist, submissions, proof, levels, decisions, history | yes | yes | Time-entry total not shown |
| Standing delegations, reports, rule builder, settings | yes | no | Administrative, web only |
| Task approval section | full, with submit | status + link | Submitting stays in the existing task completion flow |
| Idea capture, voice, AI structure and enhance | yes | yes | Capture now asks for departments when shared to departments |
| Idea list filters and sorts | yes | yes | Creator, assignee, minimum votes, schedule dates: no |
| Edit, move stage, archive, restore, delete | yes | yes | Edit has no assignee, project or approval switch |
| Vote, voters, follow, comments, suggestions, replies, reactions, resolve | yes | yes | No @mentions |
| Review: submit, choose reviewer, decide, history | yes | yes | |
| Convert, schedule (after days / after approval), cancel, retry | yes | yes | "At date and time": no |
| Activity | yes | yes | Action name, actor, time |
| Attachments | upload, delete, download | list, image preview | |
| Kanban board, drag ordering, bulk actions, stage management, view preferences, summary figures | yes | no | |

## Request sources
- Approval requests come from task checkpoints (CREATION, ASSIGNMENT, START, STATUS, COMPLETION, REOPEN) and project milestones. Ideas reuse the tables with module `IDEA` and are reviewed only inside Ideas.
- Leave and attendance corrections have their own flows and are not part of this inbox.
- Mobile adapters added: reassign, override, retry actions, request proof, inbox filters; idea delete, move, reviewer, comment edit/delete, reactions, suggestions, conversion schedule/cancel/retry, review history, activity, voters.
- Still without a mobile adapter: bulk, delegations, reports, audit export, rules, approval settings, review attachment upload, idea upload/delete, board, bulk, stages, preferences, stats.

## Backend limitations (unchanged, for the owner)
1. The idea review decision takes no submission version, so it applies to the latest submission even if the reviewer was reading an older one.
2. `/approvals/{id}` and the inbox exclude idea reviews; there is no combined "awaiting me" count.
3. `pendingChange` carries no current value; a milestone change has no "Before".
4. Review files can be attached only to task approvals.
5. Idea realtime events are one `idea.changed` signal; clients refetch.

## Verification
- `tests/unit/approvals/logic.test.ts`; `part8/approvals.test.ts` now asserts queued decisions are never sent.
- `npm test`: 51 suites passed, 12 skipped; 992 tests passed, 72 skipped (run before two last edits to test files; the two approval unit suites re-run after, 23/23).
- `tsc`: 6 errors, all in test fixtures (baseline 7). eslint: 16 errors, the baseline in `tasks/schemas.test.ts`. API and permission drift OK. iOS release JS bundle built.
- `tests/integration/live-approvals-ideas.test.ts`: 5/5 against the real backend on `task_management_ideas_approvals_test` (two levels, second reviewer refused, already resolved, stale version, required reasons, resubmit, reject, withdraw, cancel, deleted task, removed member, bad token, idea review/convert). Env: `MOBILE_API_URL`, `MOBILE_QA_OTP`, `MOBILE_QA_APPROVAL_PHONES` (four fresh fictitious numbers).
- Signed-in web preview at 375px, light and dark: badge, inbox, review screen, checklist enforcement, level 1 → 2, filter sheet, idea list/detail, idea reject with required reason, rejection while the server was down.

## Not verified
- Any native iOS or Android run, tablets, VoiceOver / TalkBack, native keyboard and safe areas, Android bundle.
- Live realtime updates in the open UI, notification tap → request, push.
- Delegate, reassign, escalate, override, request proof, retry approvers / actions: neither the live test nor the preview exercised them.
- Held-change (Before/After) rendering against a real held change (unit tests only); attachment previews.
- Idea edit, move, schedule, reviewer, comment edit/delete sheets in the UI (the API journey covers move, schedule and comments, not the sheets).
- The unchanged idea capture, AI and convert screens keep their earlier styling.

## Files
- New: `src/components/workflow.tsx`; `features/approvals/{logic,bus}.ts`, `components/{ApprovalActionSheet,ApprovalRow,InboxFilterSheet,PersonPicker}.tsx`; `features/ideas/{logic,bus}.ts`, `components/IdeaSheets.tsx`; the two tests above.
- Rewritten: approvals screens, hooks, stage timeline, task section, offline service; ideas home, detail, list hook.
- Extended: approvals and ideas api/types, `QuickIdeaCaptureSheet`, `navigation/TenantNavigator.tsx` (tab badge).
- Removed: `ApprovalDecisionSheet.tsx`, `ApprovalHandoverSheet.tsx`.
