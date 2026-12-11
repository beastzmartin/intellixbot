# Completion & Approval Engine 2.0 — Remediation Report

Date: 2026-12-11 · Branch: `fix/completion-engine-2` (worktree `/Users/muzammil/Documents/tms-completion-engine`, based on `ec37419`) · Status: **not deployed, not pushed**

## 1. Executive summary

The completion path had one P0 data-loss bug (Evidence V2 dropped before it reached the engine), one P0 information leak (the readiness endpoint answered any signed-in user, for any task id, with checklist and dependency titles, site address and the raw latest proof including GPS and signature), and several lifecycle gaps: proof decisions could be overwritten, proof could be submitted by people who could not see the task or after completion, reopening reused old proof, a blocked "edit + complete" saved half the edit, a second concurrent completion returned the open task as success, and a stored DONE status id was trusted without checking its workspace or category.

All of these are fixed inside the existing `completeTaskAuthoritatively` engine (no second engine, no new library). One additive migration introduces completion cycles and a proof idempotency key. The fixes are covered by 34 new unit tests and an 8-scenario PostgreSQL E2E suite run over HTTP with real concurrent connections.

The remediation is **not production-ready yet** only for the reasons in §15 (deployment, migration on production, a product decision on owner self-review, and the residual of FIX-07).

## 2. Verified findings

| # | Finding | Where (before) | Classification |
|---|---|---|---|
| F1 | Evidence V2 accepted by the DTO and the web client, dropped by `TasksService.submitCompletionProof` | `tasks.service.ts` `submitCompletionProof` | VERIFIED AND FIXED (FIX-01) |
| F2 | Readiness endpoint had only JWT auth; permission failure became a blocker, not a refusal; response carried raw `latestProof` and prerequisite titles | `tasks.controller.ts` `getCompletionReadiness`, engine `evaluateCompletionReadiness` | VERIFIED AND FIXED (FIX-02) |
| F3 | Readiness (a GET) invalidated drifted approvals | `approval-gate.service.ts` `completion()` | VERIFIED AND FIXED (FIX-02) |
| F4 | Proof review had no state check: decided proof could be flipped, superseded proof reviewed, completed task's proof rejected | engine `reviewCompletionProof` | VERIFIED AND FIXED (FIX-03) |
| F5 | Proof submission checked only workspace-level `TASK_UPDATE`; allowed on DONE tasks | engine `submitCompletionProof` | VERIFIED AND FIXED (FIX-04) |
| F6 | Without evidence rules a SUBMITTED proof satisfies the gate | engine readiness §6 | VERIFIED — kept as the documented `AUTO_VALIDATE` mode; manual review is the existing `requireApproval` rule (FIX-05) |
| F7 | Reopen did not check the task was DONE and kept old proof/client approval | `tasks.service.ts` `reopenTask`, `updateTask` DONE→open | VERIFIED AND FIXED (FIX-06) |
| F8 | "Edit + DONE" saved the edit, then completion failed | `tasks.service.ts` `updateTask` | VERIFIED AND FIXED (FIX-07, follow-up 2026-12-11) |
| F9 | Process-local `activeCompletions` returned the open task as success to a concurrent request | engine `completeTaskAuthoritatively` | VERIFIED AND FIXED (FIX-08) |
| F10 | Proof version `count + 1` outside a transaction | engine `submitCompletionProof` | VERIFIED AND FIXED (FIX-09) |
| F11 | `targetDoneStatusId` trusted without workspace/category check, silent fallback to another DONE status | engine, `approval-actions.service.ts` `COMPLETE_TASK` | VERIFIED AND FIXED (FIX-10) |
| F12 | `skipPermissionCheck` honoured for any caller | engine | VERIFIED AND FIXED (§19) |
| F13 | Approved `COMPLETE_TASK` marked SUCCEEDED even if the task did not complete | `approval-actions.service.ts` | VERIFIED AND FIXED (§19) |

## 3. False-positive or outdated findings

- **Automation Studio / MCP / bulk bypass**: not reproducible. `automation-actions.service.ts` uses `updateTask`, MCP uses `completeTask`/`reopenTask`, bulk uses both; all reach the engine. Checklist's own DONE write only runs when the engine is absent (dev fallback).
- **Stale approval reuse**: already handled before this work by the approval engine's snapshot drift (`drift()`, proof is a material part) and `retire()` on reopen. Only the GET side effect (F3) was wrong.
- **Duplicate proof versions in the database**: impossible — `@@unique([taskId, version])` already existed; the old race produced a 500, not a duplicate.
- **WhatsApp-triggered completion**: no such entry point exists in the code; nothing to change.

## 4. Root causes

- F1: the service-to-engine call listed fields explicitly and `evidence` was added to the DTO later without updating that list. The existing unit test called the engine directly, so the gap was invisible.
- F2/F3: readiness was designed as an internal helper (used by completion and checklist auto-complete), then exposed directly by the controller; its permission check was intentionally soft for that internal use.
- F4/F9/F10: proof and completion writes were plain read-then-write sequences without a conditional write or lock.
- F7: no notion of "which completion this proof belongs to".
- F11: `findUnique` by id with `||` fallback.

## 5. Fixes mapped to FIX-01 … FIX-10

- **FIX-01** — `TasksService.submitCompletionProof` forwards `evidence`, `expectedProofVersion`, `completionCycle`, `idempotencyKey`. `evidence` is `@IsObject()`; unreadable evidence → 400 `EVIDENCE_INVALID`; out-of-range GPS → 400 `EVIDENCE_LOCATION_INVALID`; a signature must reference a file → `EVIDENCE_SIGNATURE_INVALID`; signature/attachment files must belong to this task (existing `assertProofAttachmentsOnTask`). Client GPS is stored as reported evidence.
- **FIX-02** — new `getCompletionReadinessForUser`: loads the task, runs `assertTaskReadable` (workspace, project, department/team scope, private tasks) before evaluating; the controller uses it. The response carries `proofSummary` (id, version, status, submittedAt, cycle) instead of the raw proof; prerequisites the caller cannot read are shown as `restricted` without title/key/id. `ApprovalGateService.completion(taskId, { persist })` is read-only by default; only the completion passes `persist: true`.
- **FIX-03** — `reviewVerdict` state machine: only the newest proof of the current cycle; `SUBMITTED/PENDING_REVIEW → APPROVED|REJECTED|CHANGES_REQUESTED` once, via conditional `updateMany`; same reviewer + same decision replays; anything else 409 `PROOF_ALREADY_REVIEWED` / `PROOF_VERSION_CONFLICT`; DONE task → 409 `TASK_ALREADY_COMPLETED`. Optional `proofId` in the review DTO.
- **FIX-04** — submission requires `assertTaskReadable(..., TASK_UPDATE)` on the task (scope-aware), the project edit action, an open non-archived task and the current cycle.
- **FIX-05** — `resolveProofVerificationMode`: `NONE` / `AUTO_VALIDATE` (`requiresCompletionProof` or evidence rules) / `MANUAL_REVIEW` (`evidenceRules.requireApproval`). No new flag: existing behaviour is preserved and the existing admin setting turns manual review on. Exposed as `proof.verificationMode` in readiness.
- **FIX-06** — `tasks.completion_cycle` (starts at 1). An executed reopen (`reopenTask` or `updateTask` DONE→open) increments it in the same write, resets the task's proof fields and a client approval that was `APPROVED`. Proofs carry their cycle; readiness and review read only the current cycle; history stays in `GET /completion-proofs`. `reopenTask` refuses a non-DONE task (409 `TASK_NOT_COMPLETED`) and writes conditionally on `status DONE + cycle`, so of concurrent reopens exactly one wins. The REOPEN approval gate still runs first; a pending reopen approval does not change the cycle.
- **FIX-07** — an edit that also moves the task to DONE is completed inside `updateTask`'s own transaction (`completeInTransaction`): readiness is evaluated with the transaction client, so it sees the edit (custom fields, proof and approval settings, approval drift), and the DONE write commits with the edit. A refused completion throws inside the transaction and nothing of the edit is kept. Side effects run after the commit (`finishTransactionalCompletion`). Approvals are not invalidated from inside the transaction. When the only thing missing is an approval a published rule grants automatically, completion runs after the commit as before (the approval engine needs its own transaction). A project/list move or label changes combined with completion are refused up front with 400 `COMPLETE_SEPARATELY`, because their services write outside the transaction. The read-only `assertCompletionAllowed` stays as an early answer.
- **FIX-08** — completion writes with one conditional `updateMany` (`status not DONE`, same `completionCycle`, not archived/deleted) on every server; the loser re-reads and returns the real completed task (no events) or 409 `COMPLETION_CYCLE_CHANGED`. A concurrent call in the same process gets 409 `COMPLETION_IN_PROGRESS` (`retryable: true`); nested calls from the completion's own side effects are recognised with `AsyncLocalStorage` and are not treated as a second request.
- **FIX-09** — proof submission runs in one interactive transaction with `SELECT … FOR UPDATE` on the task row: cycle and stale-version checks, supersede open proof, `MAX(version)+1`, create, task proof fields, activity. A unique-key race becomes 409 `PROOF_VERSION_CONFLICT` (`retryable`). Optional `idempotencyKey` (unique per task): same key + same payload replays, different payload → 409 `IDEMPOTENCY_KEY_REUSED`.
- **FIX-10** — `resolveDoneStatus`: a requested DONE status must exist, belong to the task's workspace and have category `DONE` at execution time, else 409 `INVALID_COMPLETION_STATUS` and nothing is written; no silent fallback. Without a requested status the workspace's first DONE status is used, as before.

Final approval execution (§19): `skipPermissionCheck` is honoured only for `CHECKLIST_AUTO` and for `APPROVAL_FINAL` inside the `applying` context of the approved request for the same task (the dev-store approval path now runs inside that context too). `COMPLETE_TASK` / `UPDATE_STATUS→DONE` actions re-read the task and throw `APPROVAL_EXECUTION_BLOCKED` when it is not DONE, so the existing retry/backoff keeps the execution PENDING/FAILED instead of SUCCEEDED.

## 6. Additional issues found

- `approvalGate.completion()` side effect also reached `TaskStatusesService` (status deletion check) — now read-only there as well.
- `context.settings()` upserts a default `approval_settings` row on first read. Idempotent configuration default, left as is.

## 7. Files modified

Backend: `prisma/schema.prisma`, `prisma/migrations/20270118000000_task_completion_cycle/`, `prisma/rollbacks/20270118000000_task_completion_cycle.down.sql`, `src/modules/tasks/domain/completion-lifecycle.ts` (new), `src/modules/tasks/services/task-completion-engine.service.ts`, `src/modules/tasks/services/tasks.service.ts`, `src/modules/tasks/controllers/tasks.controller.ts`, `src/modules/tasks/dto/task.dto.ts`, `src/modules/approvals/services/approval-gate.service.ts`, `approval-actions.service.ts`, `approvals.service.ts`, `approval-engine.service.ts` (transaction client for `completionState`), `src/modules/custom-fields/services/custom-fields.service.ts` (transaction client for `missingRequired`/`contextOfTask`), `src/scripts/report-completion-integrity.ts` (new). Tests: `test/unit/completion-engine-2.spec.ts` (new), `test/e2e/completion-engine-2-postgres.e2e-spec.ts` (new), `test/unit/prompt4-assignment-overrides-automation.spec.ts`, `test/unit/tasks.service.spec.ts`.
Contracts: `contracts/api/openapi.json` (+16 lines, only new optional fields), `mobile-frontend/src/api/generated/openapi.ts`.
Web: `src/hooks/useTaskCompletionAction.tsx`, `src/components/tasks/TaskProofModal.tsx`, `src/lib/api/tasks.api.ts`.
Mobile: `src/features/tasks/api/unit11.ts`, `unit11Schemas.ts`, `collab/evidenceDraft.ts` (new), `detail/ProofPanel.tsx`, `detail/CompletionSheet.tsx`, `tests/unit/part11/evidence-draft.test.ts` (new).

**Left untouched because of other sessions' uncommitted work in the main folder**: everything in the main checkout. The main folder (`feat/mobile-app`) holds ~250 uncommitted files from other sessions, including `backend/src/modules/tasks/dto/task.dto.ts` (one `@IsISO8601` on bulk due dates — different hunk), `contracts/api/openapi.json`, `mobile-frontend/src/api/generated/openapi.ts`, `mobile-frontend/src/features/tasks/api/tasks.ts` and the `.ai/` files. Merging this branch needs hunk-level care on those files.

## 8. Database schema changes

Migration `20270118000000_task_completion_cycle` (additive, non-destructive, `IF NOT EXISTS`):
- `tasks.completion_cycle INTEGER NOT NULL DEFAULT 1`
- `task_completion_proofs.completion_cycle INTEGER NOT NULL DEFAULT 1` + index `(task_id, completion_cycle, version)`
- `task_completion_proofs.idempotency_key TEXT` + unique index `(task_id, idempotency_key)` (NULLs do not collide)

Rollback: `prisma/rollbacks/20270118000000_task_completion_cycle.down.sql`.

## 9. Migration and backfill

No backfill. Every existing row gets cycle 1. History before the migration cannot be split into cycles reliably, so it is not guessed: a task that was reopened before the migration keeps its old proof in cycle 1 until it is reopened again (reported by `proof_reused_after_reopen`). Applied cleanly to a fresh `task_management_completion_test`.

## 10. API contract changes (all backward compatible)

- `POST /tasks/{id}/completion-proof`: optional `evidence` (now validated as object and forwarded), `expectedProofVersion`, `completionCycle`, `idempotencyKey`.
- `POST /tasks/{id}/completion-proofs/review`: optional `proofId`.
- `GET /tasks/{id}/completion-readiness`: now 403 for callers who cannot read the task; adds `completionCycle`, `isCompleted`, `readiness {state,totalRequirements,satisfiedRequirements}`, `requirements[{key,status}]`, `proof {required,verificationMode,status,version,latest,evidenceRules}`, `approval`, `clientApproval`, `nextAction {type,allowed}`. Existing fields unchanged; `blockers[].metadata.latestProof` is now a summary.
- New 400 code `COMPLETE_SEPARATELY` (edit + complete with a move or label change). New 409 codes: `COMPLETION_IN_PROGRESS`, `COMPLETION_CYCLE_CHANGED`, `INVALID_COMPLETION_STATUS`, `TASK_ALREADY_COMPLETED`, `TASK_NOT_COMPLETED`, `TASK_ARCHIVED`, `PROOF_ALREADY_REVIEWED`, `PROOF_VERSION_CONFLICT`, `IDEMPOTENCY_KEY_REUSED`, `APPROVAL_EXECUTION_BLOCKED` (execution log only). New 400 codes: `EVIDENCE_INVALID`, `EVIDENCE_LOCATION_INVALID`, `EVIDENCE_SIGNATURE_INVALID`. Existing `APPROVAL_SUBMITTED` / `APPROVAL_PENDING` (409), `COMPLETION_EVIDENCE_INCOMPLETE`, `SUBMIT_FOR_APPROVAL` unchanged.

## 11. Permission and lifecycle changes

- Readiness requires task read access (previously: any authenticated user).
- Proof submission requires task-scoped `TASK_UPDATE` (previously workspace-level only).
- Reopening an open task is refused (previously it reset status and progress).
- `skipPermissionCheck` is no longer a general bypass.
- The workspace owner may still review their own proof (pre-existing exception) — see §15.

## 12. Web and mobile

Web: double-click guard on complete/reopen; `COMPLETION_IN_PROGRESS` / `COMPLETION_CYCLE_CHANGED` / `TASK_NOT_COMPLETED` refresh the task instead of showing a stale state; proof submit sends an idempotency key per attempt; review sends `proofId`; stale-proof 409s reload the proof history; readiness type extended. No layout changes.
Mobile: request types gain the new optional fields; readiness schema accepts the new contract. The completion sheet passes the task's evidence rules (`proof.evidenceRules`, site coordinates dropped on parse) to `ProofPanel`, which now captures one GPS reading through the existing location adapter, form answers (text, number, yes/no, choice, date) and photo slots from the task's photos (`collab/evidenceDraft.ts` mirrors the server checks), sends an idempotency key per submission and `proofId` on review, and re-reads on stale 409s.

## 13. Automated test results

Runs on 2026-12-11 (local PostgreSQL 16, own database `task_management_completion_test`):

| Check | Result |
|---|---|
| Backend `tsc --noEmit` | 0 errors |
| Backend unit + integration (97 suites) | 1035/1036, the one failure a stale reopen assertion (`tasks.service.spec.ts` reopened an open task); updated → passes |
| New `test/unit/completion-engine-2.spec.ts` | 34/34 |
| Affected unit suites after final edits (5 suites) | 83/83 |
| E2E `completion-engine-2-postgres` | 8/8, then 11/11 after the FIX-07 follow-up |
| E2E `task-location-postgres` | 10/10 |
| E2E `hierarchy-baseline-postgres` | 4/4 |
| E2E `prompt6-teams-roles-approvals-postgres` | 2/2 |
| E2E `prompt2-lifecycle-postgres` | 3/3 |
| E2E `prompt4-assignment-overrides-automation-postgres` | 2/2 |
| E2E `approvals` | 53/54 — the failing case (`holds starting… assignments`, assignment answers 403 instead of 409) fails identically on unchanged `ec37419`: pre-existing |
| E2E `part08b-http` | 0/1 — fails identically on unchanged `ec37419`: pre-existing |
| Follow-up full backend unit + integration | 97 suites, 1036/1036 |
| Follow-up `approvals` E2E | 52/54: the pre-existing assignment case, and "handles many decisions at the same moment" which timed out at 60 s under load but passes alone in ~30 s twice; on unchanged `ec37419` the same case times out at 60 s alone |
| Mobile full suite (follow-up) | 67 suites passed, 12 env-gated skipped; 1126 passed |
| Web `tsc` | 0 errors (no component tests exist for these files) |
| Mobile `tsc`, `tests/unit/part11`, `check:api-drift` | 0 errors, 75/75, OK |
| Migration on a fresh database | applied cleanly |

Lint: new files are prettier-clean; remaining `no-explicit-any` in the new tests follows the existing test style. The engine file's non-format lint errors went from 59 to 78 (same `any` patterns as the surrounding code); the approvals files were committed unformatted before this work and were not reformatted.

## 14. Concurrency test results

PostgreSQL E2E over HTTP (`completion-engine-2-postgres.e2e-spec.ts`): 6 parallel proof submissions → 6 unique versions, 1 open proof; 2 conflicting reviews at once → exactly 1 recorded, the other 409; 5 parallel completions → 1 `task.completed` activity, 1 `task.completed` outbox event, every 2xx response DONE, every other 409 `COMPLETION_IN_PROGRESS`; 3 parallel reopens → exactly 1 success, cycle 2.

## 15. Remaining blockers / product decisions

- **Decided by the owner (2026-12-11)**: workspace owners keep the ability to review their own proof (DEC-351).
- **REQUIRES MIGRATION**: production needs `prisma migrate deploy` (additive) via `deploy-backend.sh`.
- **Owner action**: merge/push and deploy; only a local commit on the fix branch was made.
- **Pre-existing, not caused here**: `approvals.e2e-spec.ts` assignment-hold case (403 vs 409) and `part08b-http.e2e-spec.ts` fail on unchanged `ec37419` as well.

## 16. Known limitations

- An edit that also completes cannot include a project/list move or label changes (400 `COMPLETE_SEPARATELY`); those are saved first in their own request.
- Mobile evidence capture covers GPS, form answers and photo slots filled from the task's own photos. Slots that demand a live camera capture and signatures cannot be captured in this build (no camera module, DEC-132; no approved library to save a drawing as a file); the app says so and points to the web app instead of sending incomplete evidence.
- Readiness counts required custom fields only while some are missing (the custom-fields service returns only the missing ones).
- Idempotency keys exist for proof submission; completion and reopen are idempotent by state (a retried completion returns the DONE task; a retried reopen answers 409 `TASK_NOT_COMPLETED`), review replays an identical decision, approval decisions keep their existing keys.
- Realtime/notifications: unchanged; events are still written to the existing transactional outbox after the completion write (not inside one transaction with it).
- Reviewer resolution for proof review is the existing `TASK_APPROVE` permission with task-scope; workflow-based reviewer assignment for proofs was not added.

## 17. Deployment

1. Merge `fix/completion-engine-2` into the release branch (hunk-level care, §7).
2. Push, then run `infrastructure/deploy/deploy-backend.sh` (backs up, then `prisma migrate deploy`).
3. Deploy web; mobile needs no forced release (all changes optional).
4. After deploy: `npx ts-node -r dotenv/config src/scripts/report-completion-integrity.ts` on the server (read-only).

## 18. Rollback

Redeploy the previous backend image. The migration is additive, so the old code runs against the new schema; drop the columns only if needed with the rollback SQL (loses cycle numbers and idempotency keys, nothing else).

## 19. Data integrity audit (dev DB, read-only, 2026-12-11)

`done_without_completed_at` 0 · `open_with_completed_at` 0 · `status_from_other_workspace` 0 · `several_open_proofs` 0 · `approved_completion_not_executed` 0 · `proof_reused_after_reopen` and `approved_proof_on_new_cycle_task` skipped (migration not applied on the dev DB). Production not inspected (no authorization).

## 20. Acceptance checklist

- [x] Evidence V2 reaches the engine and persists (unit + E2E)
- [x] Unauthorized readiness refused; no raw evidence in readiness (unit + E2E)
- [x] Readiness read-only (unit + E2E: version/updatedAt unchanged after 3 reads)
- [x] Proof review transitions enforced (unit + E2E concurrency)
- [x] Task-level proof submission authorization (unit)
- [x] Manual review not bypassed by SUBMITTED (unit)
- [x] Reopen starts a new cycle; old proof does not count (unit + E2E)
- [x] Blocked edit + complete does not persist (in one transaction; E2E incl. a rule switched on in the same edit)
- [x] No false success under concurrency (unit + E2E)
- [x] Unique proof versions under concurrency (E2E)
- [x] DONE status integrity (unit + E2E)
- [x] Approved action reports failure when the task did not complete
- [x] Web/mobile consistent contract (additive)
- [x] Automation/MCP/bulk go through the engine (code audit)
- [x] History kept (cycle 1 proof visible after reopen, E2E)
- [ ] Deployed — not done
