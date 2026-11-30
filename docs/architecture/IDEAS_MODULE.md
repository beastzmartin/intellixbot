# Ideas & Innovation Module (implemented 2026-11-30)

Product brief: [../product/IDEAS_MODULE.md](../product/IDEAS_MODULE.md).

## Files
- Backend: `backend/src/modules/ideas/` — `idea-visibility.ts` (who sees what), `idea-rules.ts` (capabilities, stage moves), `services/` (`ideas`, `idea-collaboration`, `idea-review`, `idea-conversion`, `idea-core`), `controllers/ideas.controller.ts`, `dto/idea.dto.ts`.
- Web: `web-frontend/src/app/ideas/page.tsx`, `components/ideas/`, `lib/api/ideas.api.ts`, `lib/ideas/helpers.ts`.
- Tests: `backend/test/e2e/ideas.e2e-spec.ts` (PostgreSQL `*_test` only), `web-frontend/tests/unit/ideas.test.ts`.
- Migration: `20261201000000_ideas_innovation_module` (additive).

## Models
`WorkspaceIdea` (extended), `IdeaStage`, `IdeaDepartment`, `IdeaVote` (PK idea+user), `IdeaComment` (`COMMENT` | `SUGGESTION`), `IdeaReaction`, `IdeaFollower`, `IdeaActivity`, `IdeaViewPreference`. Files are `StoredFileAsset` rows with `entityType = IDEA_ATTACHMENT`.

## API (`/api/v1/workspaces/:workspaceId/ideas`)
list/create, `board`, `stats`, `meta`, `preferences`, `bulk`, `stages[...]`; per idea: read/update/delete, `move`, `archive`, `restore`, `vote`, `voters`, `comments`, `reactions`, `follow`, `activity`, `attachments`, `review/{submit,reviewer,decision,history}`, `conversion/prefill`, `convert`, `conversion` (PUT schedule, DELETE cancel, `retry`). Full shapes: `contracts/api/openapi.json`.

## Visibility (always use `ideaVisibilityWhere` / `canViewIdea`)
- `PRIVATE`: creator only, administrators included.
- `WORKSPACE`: anyone with `idea.read`. Ideas that existed before the migration are this.
- `DEPARTMENTS`: creator, assignee, reviewer, shared-department members/managers, administrators. Assignee and reviewer must already be inside that audience.
- Hidden ideas return 404. Generic file endpoints refuse idea files. Audit records, approval titles and realtime events carry no idea text.

## Permissions
`idea.read`, `create` (edit own), `manage` (others), `share`, `collaborate` (vote, comment, files), `suggest`, `review`, `promote`, `schedule`, `stages.manage`. Promotion also needs `task.create`. Viewers read only; guests and client collaborators have none. Defaults: `permissions.constant.ts`.

## Stages
Built-ins (Captured, Under Discussion, Under Review, Approved, Planned, Converted) are created on first use, can be renamed/recoloured/limited and keep their order. Custom columns can go anywhere and be deleted (ideas fall back one column). Anything from Approved onward needs `approvalSatisfied`. Converted is reachable only by conversion. WIP limits count shared, live ideas. `status` is still written for the dashboard widget.

## Review
Stored in `ApprovalRequest/Submission/Decision/AuditLog` with `module = IDEA`; decided only in Ideas. Generic approval lists, reports, dashboards and decisions exclude/refuse them. Editing title or description after approval resets it (except by the reviewer or an administrator).

## Conversion and scheduler
`IdeaConversionService.execute`: conditional claim (`conversionState = PROCESSING`) then `TaskUnifiedService.createUnifiedTasks` with idempotency key `idea-convert:<ideaId>`, then link; files are copied to the task. A 60 s in-process timer runs due items as the person who scheduled them and re-checks permissions and approval. Rule/permission refusals become `BLOCKED`; unexpected errors `FAILED`, retried after 5 and 30 minutes (3 attempts). Claims older than 5 minutes are recovered. Reminder 24 h before.

## Integrations
Tasks, projects, departments, members, labels (created at conversion), approvals tables, notifications (`resourceType IDEA`), outbox/realtime (`idea.changed`), audit, platform storage, workspace search and dashboard widget.

## Not built
- AI assistance: the codebase has no AI provider or AI settings.
- Idea reviews in the Approvals inbox, multi-stage review workflows, Ideas reports.
- Files on individual comments (files attach to the idea); Teams as assignees (a department can be).
- Board loads at most 100 cards per column; trending ranks at most 200 ideas.
