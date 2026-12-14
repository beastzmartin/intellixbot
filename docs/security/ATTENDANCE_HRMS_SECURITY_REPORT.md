# Attendance & HRMS Security Repair (`DEC-366`)

**Date**: 2026-12-13 · **Branch**: `feat/attendance-security` (worktree `tms-attendance-security`) · not merged, not deployed · no migration, no new package

## 1. What was wrong and what changed

| Area | Problem found in the code | Now |
|---|---|---|
| Approval engine | `decideVerificationReview` caught every engine error and wrote `APPROVED` itself. `decideCorrection`, `decideLeave`, `decideWorkforceRequest` and `decidePeriodApproval` did the same for managers. All of them treated a first-level approval as final. | One helper, `approvals/services/linked-approval.helper.ts`. Engine errors reach the caller unchanged, nothing writes `approval_requests`, and an unfinished chain leaves the record as it is. Stepping in is only possible through the engine's own audited override. |
| Approval centre | `decideUnifiedApproval` decided verification reviews without engine or period lock, and approved requests that had been sent back. | Delegates to `decideVerificationReview`; sent-back requests need a new submission. |
| Client flags | `submitForApproval: false` (supervisor marks) or leaving it out (reversals) switched the policy off. | `evaluateMakerCheckerRequirement` alone decides. The flag can only ask for more review. |
| Older endpoints | `attendance/manual`, `bulk-correct`, `resolve-discrepancy`, `:id/approve` and `leave-requests/:id/approve` skipped policy, self-approval check and workflow. | Same policy and same approval request as the newer screens. |
| Maker | Requests entered for somebody else stored only the subject, so the author could approve. | `submittedByUserId` is stored by the server and checked with the engine's requester. |
| Scope | Editing used the viewing scope; bulk and import approvals checked one arbitrary employee. | Editing uses the editing scope; every affected employee is checked. |
| Consistency | Decision, record and recalculation were separate writes; the click and the engine event could both apply. | One transaction per decision. Whoever closes the open request applies it. Snapshot checked again under the lock. |
| Evidence | `attendance.view` opened selfies, devices, risk signals and timelines in its scope. | Needs evidence access for that employee, or it is the person's own. Purging needs workspace-wide evidence management; the worker stays. Nothing is deleted without a readable retention policy or while a review or request about the day is open. |
| Counts | Employees could read workspace totals (operations, sources, imports, bulk jobs, privacy, policies). Field workforce fell back to the whole department. The dashboard cache key could match for two managers. | Scoped or refused. One scope resolver. Cache key includes the person and the exact employee set. |
| Missing punch | Reported as "already checked in"; a second check-in was offered; a fix could be saved without a time; sessions stayed open. | See section 3. |
| Offline | Lower-case platform in break payloads; breaks had no idempotency key online; a key of one employee returned another's record; one failing event failed the batch. | Upper-case from the app, older queued events normalised by the server, keys bound to the employee, `RETRY` outcome keeps the punch on the device. |
| Time zones | `HH:mm` + `Z` in 4 Mobile and 5 Web places, in shift suggestions and in CSV import; the corrections page used the browser's zone. | Converted with the workspace timezone, including daylight saving and night shifts. No 09:00/18:00 defaults. |
| Policies | Drafts and other departments' policies were listed; acknowledging needed no text; repeating overwrote the time. | `GET hrms/policies/:id` returns the full text. Acknowledging needs version and content hash of that text. First acknowledgment is kept. |
| Confidential HR | Payroll, pay, payslips and tax records ignored the permission's scope; anyone with performance view could rate or acknowledge any review; comp-off ledger by `employeeId` had no scope check; directory access opened attendance summaries. | Scope enforced on lists, details and PDFs; reviews only by the reviewed person or an authorised reviewer; unpublished assessments hidden. |

## 2. Capabilities

`GET attendance/capabilities` describes the signed-in person; every endpoint checks again (`attendance-capabilities.helper.ts`).
New keys: `attendance.settings.manage`, `attendance.field.manage`, `attendance.devices.manage`, `attendance.evidence.view`, `attendance.evidence.manage`.
`attendance.manage` still includes them, so existing roles keep working. They are seeded at boot; no migration.

| | Employee | Supervisor | HR admin | Owner |
|---|---|---|---|---|
| Own attendance, own evidence | yes | yes | yes | yes |
| Team / department / workspace records | – | team | all | all |
| Approvals, evidence of others | – | team | all | all |
| Operations, settings, devices, evidence purge | – | – | all | all |

## 3. Missing punch

1. The shift rules flag the day. Nothing fills in a time; shift hours are a labelled suggestion.
2. The same day blocks a second check-in (`MISSING_PUNCH_UNRESOLVED`). `unresolvedPunchPolicy` in Attendance Settings extends that to later days: until a correction is sent, or until it is approved. Default: same day only.
3. The employee sees the open day (`GET attendance/my/unresolved-punches`), enters the real time and sends it.
4. Approval closes the open session and the discrepancy in one transaction.

## 4. Behaviour that people will notice

- An administrator without a seat on an approval gets `APPROVER_NOT_ELIGIBLE` in the attendance and leave screens. The approval centre's override still works for people with `approval.override`.
- With maker-checker on (the default), reversals and changes to one's own attendance need a second person. A one-person workspace has to switch `blockSelfApproval` or maker-checker off.
- Older app versions cannot acknowledge policies, because they never loaded the text.
- When the owner submits a request and is the only fallback approver, a workspace administrator or HR now receives it.

## 5. Found while checking in the running apps

- **Permissions could come back after a role change** (`authorization.service.ts`, all modules): a permission read that was already running when the cache was cleared wrote the old permissions back for up to 15 seconds. Such a result is no longer cached. Test: `permission-cache-race.spec.ts`.
- **Partly approved attendance requests got stuck**: they were stored as `IN_REVIEW`, which month closing, payroll readiness, counts, HRMS and both apps did not look for. They stay `PENDING` until the last level now; existing `IN_REVIEW` rows are accepted by closing, payroll, HRMS and the Web corrections page.
- The approver did not see a requested check-out when no check-in was requested. Both are shown in the workspace timezone now.

## 6. Not done

- Direct decisions on expenses, loans, job requisitions, exits, appraisals, profile corrections, transfers and payroll runs check permission, scope and (mostly) self-approval, but do not ask a linked approval workflow first.
- Several Web attendance screens (records table, live board, calendar, field, devices) show times in the viewer's own timezone. Stored times are right.
- If submitting to the approval engine fails, leave and period closing fall back to a direct decision by a second authorised person (existing behaviour).
- Mobile was checked in the phone-size browser preview, not on a device.

## 7. Failures that also exist without this work

- Five tests in `approvals.e2e`; `prompt6` HIER-009 (the test database was built without the migration SQL); 29 unit tests in completion-engine-2, hrms-lifecycle, prompt4, task-security-hardening and tenant-iam.
- Mobile: two tests that expect removed comment capabilities (`part1-graphite-screens`, `contract-part10`) and two type errors in `TaskDetailScreen.tsx`.
