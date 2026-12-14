# Project issue audit — 2026-12-14

Revision reviewed: `d7f9897`, branch `fix/bugs-and-misc-improvements`.

Scope: targeted local source review of task creation/duplication, HRMS financial decisions, infrastructure recovery, API errors, CI and project governance. No production access, deployments, migrations, dependency installs or application changes. This is not an exhaustive security certification.

## Prioritized findings

### AUD-01 — HIGH: Task duplication accepts a destination list without tenant/project validation

Evidence: `backend/src/modules/tasks/services/tasks.service.ts:5649` and `:5664`; `backend/prisma/schema.prisma:1415`.

`POST /tasks/:taskId/duplicate` validates access to the original task/project, then writes `dto.targetTaskListId` directly while keeping the original workspace/project. There is no destination lookup or authorization. The database relation checks the list ID alone, not its workspace. A known list ID from another workspace or a restricted project can create an inconsistent cross-scope relationship. Deleting that destination list can also cascade-delete the incorrectly linked task. This does not by itself establish cross-tenant read access.

Reproduction: executed the real `TasksService.duplicateTask` method with mocked persistence, no database writes. It wrote workspace `workspace-a` and list `foreign-list` with **zero destination lookups**. Database exploit not exercised.

Fix: resolve an active destination list in the authorized workspace, validate destination project permissions, and enforce coherent workspace/project/list relationships before writing. Add HTTP tests against PostgreSQL for foreign workspace and inaccessible project lists.

### AUD-02 — HIGH: Duplicated tasks bypass CREATION and ASSIGNMENT approval gates

Evidence: `backend/src/modules/tasks/services/tasks.service.ts:5660`, `:5710`, `:5778`; compare ordinary creation at `:1237` and `backend/src/modules/approvals/services/approval-gate.service.ts:148`.

Duplication inserts the task and copied assignees and emits its event without calling `approvalGate.created` or `approvalGate.assign`. Copying `requiresApproval` does not evaluate creation/assignment workflow rules or set a creation hold. A person allowed to duplicate can therefore create/assign work outside the configured gate.

Reproduction: the same direct-method probe supplied an approval gate and observed **zero gate calls**. Source also confirms copied assignments are written directly. Live workflow scenario not exercised.

Fix: route every creation entry point through a shared policy-enforcing orchestration, applying approval holds before publishing events or assignments. Cover duplication with active creation and assignment rules.

### AUD-03 — HIGH: HRMS direct expense/loan decisions bypass linked approval workflows

Evidence: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts:393`, `:426`, `:662`, `:687`.

Creation can attach `approvalRequestId`, but direct decision methods check permissions/scope/status and immediately reconcile the financial record. They do not check or resolve that linked request. An authorized expense/loan approver can approve an item while its multi-stage workflow is pending, leaving the workflow inconsistent with the financial record.

Fix: when a linked workflow exists, require a valid workflow decision and reconcile only from its terminal outcome. Preserve direct decisions only where policy explicitly allows them. This issue was previously noted in project memory and remains present in source.

### AUD-04 — HIGH: Global rate-limit window defaults to 60 milliseconds

Evidence: `backend/src/config/app.config.ts:17`, `backend/src/app.module.ts:79`, `backend/src/config/env.validation.ts:60`, `backend/.env.example:18`.

The default/example TTL is `60`, passed unchanged to the installed Nest throttler, whose storage treats it as milliseconds. Most endpoints therefore get 120 requests per roughly 60 ms rather than per minute. Explicit per-route `60_000` overrides, including sensitive authentication routes, are unaffected. Production configuration was not inspected.

Reproduction: the installed throttler storage returned one hit initially and again after 85 ms for the same key with TTL 60; reset time was zero seconds.

Fix: define/document consistent units, use a 60,000 ms minute, and inspect deployed configuration. Add a test that proves a request remains counted beyond 60 ms.

### AUD-05 — HIGH: Financial approval updates are vulnerable to concurrent conflicting decisions

Evidence: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts:436`, `:440`, `:697`, `:699`, `:727`, `:738`.

Expense and loan reconciliation read status before performing unconditional ID-only updates. Two requests can both observe pending status and then approve/reject the same item. For loans, approval can create scheduled repayment rows while a racing rejection overwrites the loan status; the status check is outside the transaction. This is a source-confirmed missing concurrency guard; a real database race was not run.

Fix: atomically claim the expected pending state inside the transaction using a conditional update/lock; ensure exactly one decision wins and losing requests produce no repayment/audit/event effects.

### AUD-06 — MEDIUM: Approval submission failures silently fall back to direct handling

Evidence: `backend/src/modules/hrms/services/hrms-expenses-benefits.service.ts:348`, `:374`, `:606`, `:629`.

Expense and loan creation catch every workflow submission error without reporting it. A database or workflow failure can leave a successful-looking pending financial item with no linked request. The caller and operators receive no indication that its configured approval route failed.

Fix: distinguish an intentional no-workflow policy from operational failure; roll back or persist a visible recoverable failure with retry/audit information. Do not silently change the approval route.

### AUD-07 — MEDIUM: Redis reconnects stop permanently after a brief outage

Evidence: `backend/src/core/cache/redis.service.ts:28`; consumers include `backend/src/modules/integrations-hub/messaging/whatsapp-session.service.ts`.

The retry strategy returns null after three retries for every environment, although its comment says dev/test. Startup failure or an outage lasting beyond those retries leaves the client disconnected until restarted or explicitly reconnected; this service has no recovery loop. WhatsApp conversational state and other Redis consumers can remain unavailable after Redis recovers.

Fix: retain bounded-backoff reconnection in production, use correct readiness lifecycle events and verify outage/recovery behavior. Previously recorded in memory; reconfirmed in source.

### AUD-08 — MEDIUM: Task persistence and creation approval are not atomic

Evidence: `backend/src/modules/tasks/services/tasks.service.ts:1099` and `:1237`; `backend/src/modules/approvals/services/approval-gate.service.ts:161`.

Normal creation commits the task/assignments before applying the approval hold and submitting its workflow. A crash/failure between those steps leaves a durable task without its mandatory creation approval. Merely returning an error does not undo the earlier commit.

Fix: persist the required hold with the task and reliably submit/recover its approval through a transactional mechanism. Exercise a forced failure between persistence and workflow submission. Previously recorded as WA-8; still present.

### AUD-09 — MEDIUM: Checked-in CI does not gate database behavior or either frontend

Evidence: `.github/workflows/backend-ci.yml:6`, `:12`, `:52`; it is the only checked-in workflow.

The workflow filters backend/contracts paths, then runs backend unit checks/build. It has no PostgreSQL/Redis services, migration-on-empty-database check, integration/E2E run, web/mobile validation, or API/permission drift gate. A frontend-only PR can avoid this workflow entirely. External hosting checks/branch protection were not inspected.

Fix: add appropriate app-specific checks and an isolated PostgreSQL E2E/migration job. Gate tenant isolation, approval behavior and generated contracts before release.

### AUD-10 — LOW: Governance and error contracts disagree with repository behavior

Evidence: `PROJECT.md:11`, `.ai/CONTEXT.md:4`, `.ai/MEMORY.md:31`, `ROADMAP.md`; `backend/src/common/filters/http-exception.filter.ts:118`.

Foundational documents variously describe Phase 0, Phase 3, unimplemented clients and mobile blocking, despite implemented web/mobile applications and recent delivery reports. This can misdirect future work. Separately, the mandated RFC 7807 response is implemented as a custom success/error/meta JSON envelope rather than a Problem Details document. Existing clients may rely on that envelope, so changing it requires coordinated contract work.

Fix: reconcile current phase/blockers from owner-approved work and align API specifications/governance with an explicitly chosen error contract.

## Verification and limits

- Web `npm test`: **317/317 tests passed, 70 suites**.
- Mobile `check:api-drift`: passed. `check:permissions-drift`: passed, **320 keys**.
- Real duplicate-method probe with mocked persistence: foreign destination written without lookup; no approval gate called.
- Installed throttler storage probe: TTL 60 expired between requests 85 ms apart.
- Web `npm run typecheck`: failed before TypeScript checking. Installed Next is **14.2.35**, React **18.3.1**, while package.json declares Next **^16.5.1**, React **^19.3.1**. `next typegen` was interpreted as a directory. This is a local dependency-tree mismatch, not proof the clean current dependency tree is broken. No packages were changed.
- Backend full typecheck: interrupted after extended execution without a result; neither success nor compiler failure established.
- Broad backend unit run: interrupted; SMTP tests hit **listen EPERM** because this sandbox disallows opening their local capture server. These failures are environment-blocked, not established SMTP defects. No all-tests-pass claim is made.
- Targeted backend unit tests (isolated transpilation): **3/3 suites, 38/38 passed**: `task-security-hardening`, `tenant-iam-security`, `hrms-payroll`. This does not replace full TypeScript checking or real database tests.
- PostgreSQL E2E/migration validation, production configuration, signed-in browser flows, provider delivery and native device compilation were not performed. Old memory entries were not treated as proof that fixed bugs remain.

## Recommended repair order

1. Close task duplication destination and approval gaps (AUD-01/02).
2. Enforce linked financial workflows and atomic decisions (AUD-03/05/06).
3. Correct global TTL and production Redis recovery (AUD-04/07).
4. Make creation approval durable (AUD-08), then add missing CI gates (AUD-09).
5. Restore matching local frontend dependencies and reconcile governance/contracts (AUD-10).
