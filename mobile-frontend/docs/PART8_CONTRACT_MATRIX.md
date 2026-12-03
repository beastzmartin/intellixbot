# Part 8 — Contract-to-Feature Implementation Matrix

> Generated from direct inspection of `contracts/api/openapi.json` and `backend/src/modules/{approvals,automations,ideas,ai,tasks,realtime}`. Every bound route and RBAC key is verified by `mobile-frontend/tests/unit/part8/contract-part8.test.ts`.

---

## 1. Module A — Enterprise Approval Engine

| Feature | Endpoint | Method | Request | Response | Permissions | Entitlements | Context | Realtime | Offline | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Approval Dashboard Metrics | `/api/v1/workspaces/{workspaceId}/approval-dashboard` | `GET` | Path `workspaceId` | `ApprovalDashboardSchema` | `approval.read` | Workspace approvals module | Workspace | `approval.*` | Cached read | Implemented & Tested |
| Approval Effective Permissions | `/api/v1/workspaces/{workspaceId}/approval-permissions` | `GET` | Path `workspaceId` | Object (`approval.*` flags) | `approval.read` | Workspace approvals module | Workspace | `permissions.changed` | Read-only cached | Implemented |
| Approval Inbox (Paginated / Filtered) | `/api/v1/workspaces/{workspaceId}/approvals` | `GET` | Query `tab`, `search`, `priority`, `status`, `sort`, `page`, `limit` | `ApprovalInboxResponseSchema` | `approval.read` | Workspace approvals module | Workspace | `approval.*` | Scope-keyed cache | Implemented & Tested |
| Approval Detail & Stage Timeline | `/api/v1/approvals/{approvalId}` | `GET` | Path `approvalId` | `ApprovalDetailsSchema` | `approval.read` | Workspace approvals module | Workspace | `approval.*` | Scope-keyed cache | Implemented & Tested |
| Task Approval Summary | `/api/v1/tasks/{taskId}/approval` | `GET` | Path `taskId` | `TaskApprovalSummarySchema` | `approval.read` | Workspace approvals module | Workspace | `approval.*` | — | Implemented & Tested |
| Submit Task for Approval | `/api/v1/tasks/{taskId}/approval/submit` | `POST` | `{comment?}` | `ApprovalAckSchema` | `approval.submit` | Workspace approvals module | Workspace | `approval.submitted` | Online only | Implemented |
| Decide Stage (`APPROVE`, `REJECT`, `REQUEST_CHANGES`) | `/api/v1/approvals/{approvalId}/decisions` | `POST` | `{decision, comment?, rejectionReason?, revisionInstructions?, stageId?, submissionVersion?, checklist?, idempotencyKey?}` | `ApprovalAckSchema` | `approval.decide` | Workspace approvals module | Workspace | `approval.decided` | Policy-gated FIFO outbox; 409 conflict halt | Implemented & Tested |
| Delegate Stage | `/api/v1/approvals/{approvalId}/delegate` | `POST` | `{stageId?, toUserId, reason}` | `ApprovalAckSchema` | `approval.delegate` | Workspace approvals module | Workspace | `approval.delegated` | Online only | Implemented |
| Escalate Stage | `/api/v1/approvals/{approvalId}/escalate` | `POST` | `{stageId?, reason}` | `ApprovalAckSchema` | `approval.escalate` | Workspace approvals module | Workspace | `approval.escalated` | Online only | Implemented |
| Withdraw Request | `/api/v1/approvals/{approvalId}/withdraw` | `POST` | `{reason?}` | `ApprovalAckSchema` | Requester / `approval.cancel` | Workspace approvals module | Workspace | `approval.withdrawn` | Online only | Implemented |
| Cancel Request | `/api/v1/approvals/{approvalId}/cancel` | `POST` | `{reason?}` | `ApprovalAckSchema` | `approval.cancel` | Workspace approvals module | Workspace | `approval.cancelled` | Online only | Implemented |
| Resubmit Request | `/api/v1/approvals/{approvalId}/resubmit` | `POST` | `{notes?}` | `ApprovalAckSchema` | `approval.submit` | Workspace approvals module | Workspace | `approval.resubmitted` | Online only | Implemented |
| Comment on Approval | `/api/v1/approvals/{approvalId}/comments` | `POST` | `{content, isInternalOnly?}` | `ApprovalAckSchema` | `approval.read` + comment eligible | Workspace approvals module | Workspace | `approval.commented` | Online only | Implemented |
| Upload Supporting Attachment | `/api/v1/approvals/{approvalId}/attachments` | `POST` | `FormData` (`file`) | `ApprovalAckSchema` | `approval.read` / submitter | Workspace approvals module | Workspace | — | Online only | API Bound |
| Bulk Approval Action | `/api/v1/workspaces/{workspaceId}/approvals/bulk` | `POST` | `{approvalIds, decision, comment?, idempotencyKey?}` | `{succeeded, failed}` | `approval.bulk` | Workspace approvals module | Workspace | `approval.*` | Online only | API Bound |
| Delegations Rules List/Create/Delete | `/api/v1/workspaces/{workspaceId}/approval-delegations`, `/api/v1/approval-delegations/{delegationId}` | `GET`/`POST`/`DELETE` | `{delegateToUserId, startsAt, endsAt}` | Delegation list / ack | `approval.delegate` | Workspace approvals module | Workspace | — | Online only | API Bound |

---

## 2. Module B — Workflow Automation Management

| Feature | Endpoint | Method | Request | Response | Permissions | Entitlements | Context | Realtime | Offline | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| List Workspace Automations | `/api/v1/workspaces/{workspaceId}/automations` | `GET` | Query `status?` (`ACTIVE`, `PAUSED`, `ARCHIVED`) | `AutomationListSchema` | `automation.read` | Automations module | Workspace | `automation.*` (focus revalidation) | Cached read | Implemented & Tested |
| Automation Rule Detail & Node Graph | `/api/v1/automations/{automationId}` | `GET` | Path `automationId` | `AutomationDetailSchema` | `automation.read` | Automations module | Workspace | — | Cached read | Implemented & Tested |
| Activate Automation | `/api/v1/automations/{automationId}/activate` | `POST` | `{}` | `{success?, status}` | `automation.manage` | Automations module | Workspace | `automation.*` | **Online only** | Implemented |
| Pause Automation | `/api/v1/automations/{automationId}/pause` | `POST` | `{}` | `{success?, status}` | `automation.manage` | Automations module | Workspace | `automation.*` | **Online only** | Implemented |
| Archive Automation | `/api/v1/automations/{automationId}/archive` | `POST` | `{}` | `{success?, status}` | `automation.manage` | Automations module | Workspace | `automation.*` | **Online only** | Implemented |
| Dry-Run Server Simulation | `/api/v1/automations/simulate` | `POST` | `{taskId, triggerType, conditions, actions}` | `AutomationSimulationResultSchema` | `automation.read` | Automations module | Workspace | None | **Online only** | Implemented & Tested |
| Execution History & Action Logs | `/api/v1/automations/{automationId}/executions` | `GET` | Query `limit?`, `status?` | `AutomationExecutionsSchema` | `automation.read` | Automations module | Workspace | Pull / focus reload | Cached read | Implemented & Tested |

---

## 3. Module C — Ideas Management & Idea-to-Task Conversion

| Feature | Endpoint | Method | Request | Response | Permissions | Entitlements | Context | Realtime | Offline | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ideas Home & Space Filter (`ALL`, `SKETCHPAD`, `OPEN`, `TEAM`) | `/api/v1/workspaces/{workspaceId}/ideas` | `GET` | Query `space?`, `scope?`, `search?`, `sort?`, `page`, `limit` | `IdeaListResponseSchema` | `idea.read` | Ideas module | Workspace (or Personal sketchpad) | `idea.*` | Cached list + `ideaDraftStore` | Implemented & Tested |
| Ideas Meta (Categories, Stages, Tags) | `/api/v1/workspaces/{workspaceId}/ideas/meta` | `GET` | Path `workspaceId` | `IdeaMetaSchema` | `idea.read` | Ideas module | Workspace | — | Cached read | Implemented |
| Create Idea (Quick Capture / Draft Sync) | `/api/v1/workspaces/{workspaceId}/ideas` | `POST` | `{title, description, category?, priority?, visibility?, tags?}` | `IdeaItemSchema` | `idea.create` | Ideas module | Workspace | `idea.changed` | Saved locally in `ideaDraftStore` | Implemented & Tested |
| Idea Detail, Update, Vote, Follow | `/api/v1/workspaces/{workspaceId}/ideas/{ideaId}`, `.../vote`, `.../follow` | `GET`/`PATCH`/`POST` | Patch fields / toggle | `IdeaItemSchema` / ack | `idea.read`, `idea.update`, `idea.vote` | Ideas module | Workspace | `idea.*` | Detail cached | Implemented & Tested |
| Comments & Attachments | `.../ideas/{ideaId}/comments`, `.../attachments` | `GET`/`POST`/`DELETE` | `{body, parentId?}` / `FormData` | `IdeaCommentsResponseSchema` / `IdeaAttachmentSchema[]` | `idea.comment` | Ideas module | Workspace | `idea.*` | Cached read | Implemented |
| Review Submit & Decision | `.../review/submit`, `.../review/decision` | `POST` | `{note?}` / `{decision, comment?}` | Ack | `idea.review` | Ideas module | Workspace | `idea.*` | **Online only** | Implemented |
| Single-Task Conversion & Prefill | `.../conversion/prefill`, `.../convert` | `GET`/`POST` | `{task, confirmShare?}` | `IdeaPrefillSchema`, `{taskId}` | `idea.convert`, `task.create` | Ideas module | Workspace | `idea.*` | **Online only** | Implemented & Tested |
| Idea AI Voice Transcribe & Structure | `/api/v1/workspaces/{workspaceId}/ai/ideas/transcribe`, `.../transcribe/upload`, `.../structure` | `POST` | `{audioBase64?, language?}` / `FormData` / `{text}` | `TranscribeResultSchema` / `IdeaAiStructureResponseSchema` | `idea.create` + AI rights | AI Engine + Ideas | Workspace | — | Online only; preserves raw text on failure | Implemented |
| Idea AI Studio (Improve/Expand/Summarize/Similar/Discussion Summary) | `.../ai/ideas/actions`, `.../similar`, `.../{ideaId}/discussion-summary` | `POST` | `{action, ideaId, note?, regenerate?}` | `IdeaAiActionResponseSchema` / `IdeaAiSimilarSchema` / `IdeaAiDiscussionSummarySchema` | `idea.update` + AI rights | AI Engine | Workspace | — | Explicit confirmation before overwrite | Implemented & Tested |
| Multi-Task AI Breakdown & Linkage | `.../ai/ideas/{ideaId}/task-plan` (`GET`), `.../ai/ideas/{ideaId}/link-tasks` (`POST`) | `GET`/`POST` | `{taskIds, confirmShare?}` | `IdeaAiTaskPlanSchema` | `idea.convert`, `task.create` | AI Engine + Ideas | Workspace | `idea.*` | Online only | Implemented & Tested |

---

## 4. Module D — Advanced AI Assistant & Voice Task Creation

| Feature | Endpoint | Method | Request | Response | Permissions | Entitlements | Context | Realtime | Offline | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Task AI Context & Limits | `/api/v1/workspaces/{workspaceId}/tasks/ai/context` | `GET` | Path `workspaceId` | `AiTaskContextSchema` | `task.create` + AI enabled | AI Engine | Workspace | — | Cached read | Implemented & Tested |
| Voice Audio Transcription (JSON Base64 / Multipart Upload) | `/api/v1/workspaces/{workspaceId}/tasks/ai/transcribe`, `.../transcribe/upload` | `POST` | `{audioBase64, language?}` / `FormData` (`file`) | `TranscribeResultSchema` | `task.create` + AI enabled | AI Engine + Voice allowance | Workspace | — | Online only; audio adapter fails closed when unlinked | Implemented & Tested |
| Natural Language Draft Generation & Single-Draft Regenerate | `.../tasks/ai/drafts`, `.../drafts/regenerate` | `POST` | `{instruction, ...context}` | `DraftsResponseSchema` / `RegenerateResponseSchema` | `task.create` + AI enabled | AI Engine | Workspace | — | Local pre-validation via `computeLocalDraftWarnings` | Implemented & Tested |
| Server Draft Validation & Text Assist | `.../tasks/ai/drafts/validate`, `.../tasks/ai/assist` | `POST` | `{drafts}` / `{mode, ...}` | `ValidateDraftsResponseSchema` / `AssistResponseSchema` | `task.create` + AI enabled | AI Engine | Workspace | — | — | Implemented |
| Idempotent AI Batch Task Create | `.../tasks/ai/create` | `POST` | `{drafts, idempotencyKey}` | `CreateTasksResultSchema` | `task.create` | AI Engine | Workspace | `task.created` | Online only (stable UUID v4 key) | Implemented |
| Workspace AI Overview & Text Writing Assistant | `.../ai`, `.../ai/generate`, `.../ai/rewrite`, `.../ai/summarize`, `.../ai/translate` | `GET`/`POST` | Prompt / text / target language | `WorkspaceAiOverviewSchema`, `AiTextResultSchema` | `ai.use` (`ai.read`) | AI Engine entitlements | Workspace | — | Online only | Implemented & Tested |
| Read-Only AI Usage & Billing Credits | `/api/v1/workspaces/{workspaceId}/ai/usage`, `.../ai/billing` | `GET` | Path `workspaceId` | `WorkspaceAiBillingSchema` | `ai.read` | AI Billing | Workspace | — | Cached read | Implemented & Tested |

---

## 5. Documented Backend Gaps & Dependencies (Not Fabricated on Mobile)

1. **Automations — Rule Duplication & Execution Retry**: `backend/src/modules/automations/controllers/automations.controller.ts` does not expose `POST /automations/:id/duplicate` or `POST /automations/:id/executions/:execId/retry`. Mobile omits duplicate/retry controls rather than building fake endpoints.
2. **Automations — Node Types & Execution Realtime Event**: `AutomationsService` supports trigger types `TASK_CREATED`, `TASK_STATUS_CHANGED`, `TASK_PRIORITY_CHANGED`, `TASK_ASSIGNEE_ADDED`, `TASK_COMPLETED`, `TASK_REOPENED`, `COMMENT_CREATED` and actions `UPDATE_TASK_STATUS`, `UPDATE_TASK_PRIORITY`, `ASSIGN_USER`, `ASSIGN_DEPARTMENT`, `ADD_COMMENT`, `SEND_NOTIFICATION` (no `DELAY`/`BRANCH` nodes), and does not emit `automation.executed` to `outboxService`. Mobile renders unknown server nodes with a graceful read-only fallback card (`describeTrigger`/`describeAction`) and refreshes execution logs via pull-to-refresh / screen focus.
3. **Approvals — Attachment Listing Endpoint**: `GET /approvals/:id` includes `task.attachments`; there is no separate `GET /approvals/:id/attachments` route in `approvals.controller.ts` (only `POST /approvals/:id/attachments` for upload).
4. **Ideas — Optimistic Concurrency Token on `PATCH /ideas/:id`**: `UpdateIdeaDto` lacks an `expectedVersion` / OCC token; mobile AI Enhancement checks `source.updatedAt !== idea.updatedAt` prior to applying proposed edits so stale AI output cannot silently overwrite newer changes.
5. **Native Binary Linking (`MOB3-001`)**: `ios/` and `android/` native projects are not yet generated in `mobile-frontend/`. Live microphone recording (`NativeModules.AtmpAudioRecorder`) and SQLite/WatermelonDB native JSI adapters stay behind clean runtime boundaries (`AudioRecorderAdapter` fails closed with `AUDIO_RECORDER_UNAVAILABLE`, and `PersistentStorageAdapter` backs offline storage via `AsyncStorage`).
