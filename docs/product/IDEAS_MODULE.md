# Ideas & Innovation Management Module — Specification

- **Status**: `PLANNED` (specification only; no implementation)
- **Target Phase**: After Phase 4 (Core Task & Project Engine) and Phase 5 (Advanced Views / Kanban). See [ROADMAP.md](../../ROADMAP.md) §2.
- **Dependencies**: Phase 1 (backend foundation), Phase 2 (auth — blocked on OTP docs), Phase 3 (web shell), Phase 4 (tasks, projects, departments, workspace members), Phase 5 (Kanban primitives), Phase 6 (notifications, real-time).
- **Source**: Product owner's brief, recorded verbatim in summary form below. Requirement IDs are to be assigned in `REQUIREMENTS.md` when the module is scheduled.

> Implementation rules still apply when this module starts: reuse existing services (tasks, projects, departments, approvals, notifications, tags, AI, audit, storage), server-side authorization on every operation, workspace-scoped queries, RFC 7807 errors, and no new dependencies without approval.

---

## 1. Ideas Dashboard
- Workspace navigation entry "Ideas".
- Real-time summary cards: Total Ideas, My Ideas, Total Votes, Total Suggestions, Awaiting Review, Scheduled Conversions, Converted into Tasks, Conversion Rate.
- Quick idea capture bar: instant save, visibility selection, keyboard shortcuts.
- Prominent "+ New Idea" button.

## 2. Idea Spaces & Visibility
- **Sketchpad (Private)**: personal drafts, visible only to creator; can move ideas to other spaces; can convert to task with sharing confirmation.
- **Open Floor (Workspace)**: visible to authorized workspace members; discussions, voting, suggestions, trending/popular ideas.
- **Team Room (Department)**: department-scoped; shareable with one or more authorized departments; department voting, discussions and filtering; manager and member collaboration.
- Visibility enforced by backend authorization, never by frontend filters alone.

## 3. Advanced Kanban Board
- Default stages: Captured, Under Discussion, Under Review, Approved, Planned, Converted to Task.
- Rejected and archived ideas reachable through separate filters.
- Drag-and-drop between permitted stages; persistent positions and ordering; card reordering.
- Custom columns and stage names; column colors and descriptions; per-column counts; collapse/expand; horizontal scroll; quick create inside a column.
- Optional WIP limits. Group by department, assignee, priority or category.
- Bulk selection and bulk actions.
- Real-time sync via existing infrastructure. Touch-friendly. Keyboard and menu alternatives to drag-and-drop.
- Card shows: title and short description, creator and assignee avatars, department, visibility, priority, tags, vote count, suggestion/comment count, attachment count, scheduled conversion date, linked task status, quick action menu.
- Dragging must not bypass approval. Moving to "Converted to Task" runs the real conversion workflow, not a status update.

## 4. Views
- Kanban, List, Grid/Card, Calendar (scheduled conversions), My Ideas, Trending, Archived.
- Per-user persisted view preferences and filters.
- Search, sort and filter by visibility, department, creator, assignee, stage, tags, priority, votes, conversion status.

## 5. New Idea Modal
- Consistent with the existing "Assign New Task" modal.
- Fields: title; rich-text description; AI expand description; tags (inline creation); assignee (individual or supported team); department; related project (optional); priority; category; attachments; visibility; review/approval requirement; automatic conversion settings.
- Visibility: Only Me / Entire Workspace / Selected Departments.
- Conversion: Manual / After X days / At specific date-time / After approval.
- Conditional fields shown only when relevant.

## 6. AI Assistance
- Actions: expand description, improve/refine, suggest actionable steps, suggest tags and categories, generate task description, generate implementation checklist, summarize discussion.
- Only on explicit user action. Never consume tokens on load, save or view.
- Reuse existing AI provider, settings and usage limits. Minimal context, capped output length.

## 7. Voting, Suggestions & Collaboration
- Upvote / remove vote; one vote per user per idea (enforced in DB).
- Suggestions (visually distinct from comments), comments with threaded replies, @mentions, reactions, attachments, activity timeline, follow/unfollow, notifications.
- Sort by popularity, recent activity, creation date, most discussed.

## 8. Review & Approval
- Integrates with existing approval and permission systems.
- Submit for review, assign reviewer, approve, reject, request changes, reviewer comments, approval history, resubmit after revision.
- Optional approval gate before task conversion.
- Managers and admins review according to workspace and department permissions.

## 9. Promote to Task
- Prominent "Promote to Task" action opens the existing task creation modal pre-filled: title, description, assignee, department, project, priority, tags, attachments, AI checklist (if generated).
- User can edit remaining fields before confirming.
- On success: link idea↔task; preserve votes, discussions and history; show linked task progress in idea; record conversion date and converter; block duplicate task creation; navigate idea↔task.
- Original idea is never deleted by conversion.

## 10. Automatic Conversion (Scheduler)
- Triggers: after N days; at date-time; after approval.
- Actions: reschedule, cancel. States: pending, successful, blocked, failed.
- Reminders before conversion; failure notifications; controlled retries with a cap.
- Pre-conversion checks: permissions, assignee availability, required task fields, approval status.
- Transactional and idempotent (unique conversion key per idea) to prevent duplicate tasks under retries or concurrent requests.

## 11. Detail Drawer / Page
- Tabs/sections: Overview, Discussion, Suggestions, Voters, Attachments, Approval History, Activity Timeline, Linked Tasks.
- Authorized actions: edit, share, change stage, promote, archive, restore.

## 12. Roles & Permissions
- Roles: Super Admin, Workspace Owner, Admin, Manager, Employee, Client/Guest (where applicable).
- Granular permissions: view, create, edit own or authorized, share, vote and comment, submit suggestions, review and approve, promote, schedule conversions, manage Kanban stages, archive and delete.
- Tenant isolation and department-level access enforced on all endpoints, search, notifications, activity feeds and attachments.

## 13. Integrations
- Task Management, Projects, Departments, Employees/Team Members, Workspace Management, Approval Workflows, Notifications, Tags, AI Services, Activity & Audit Logs, Dashboard & Reports, storage abstraction (Cloudflare R2 if configured).

## 14. UI/UX
- Compact stats, sticky Kanban headers, smooth animations, inline editing, quick-action menus, responsive drawers, skeleton loaders, meaningful empty states, light and dark mode, desktop and mobile responsiveness, optimistic updates with rollback.
- Follows the existing design system.

## 15. Performance, Security & Architecture
- Strict workspace isolation; server-side authorization per operation; pagination and lazy loading.
- Kanban queries return card summaries only; discussions loaded on demand.
- Indexes on workspace_id, stage, department, conversion schedule and vote keys.
- Input validation; reuse caching and real-time services; historical records preserved; duplicate votes and conversions prevented; backward-compatible migrations.

## 16. Documentation Obligations (when built)
- Update project AI docs with: module architecture, key models and endpoints, visibility/permission rules, stage management, conversion workflow, scheduler behavior, integrations, implementation file paths. Keep concise.

## 17. Completion Criteria (when built)
- Working frontend, backend, database, permissions, Kanban interactions, voting, suggestions, approval and conversion. No static UI, dummy data or placeholder actions.
- Final report: features, changed files, migrations, test results, blockers.

---

## Open Questions (to resolve before scheduling)
1. Department model and team-assignment model — owned by Phase 4?
2. AI provider selection — still `PROPOSED` in `.ai/MEMORY.md`.
3. Client/Guest role — is it in scope for the first release?
4. Attachment storage — Cloudflare R2 configured or local-abstraction only?
