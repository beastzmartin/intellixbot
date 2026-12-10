# Notifications overhaul, member lifecycle alerts and stabilization — audit and verification (2026-12-10)

Scope: the notification engine (producers → outbox → engine subscribers → recipient resolution → delivery
guards → inbox reads), member lifecycle notices, completion-evidence follow-ups (EVD-002, EVD-003), the web
and mobile notification UX, DEPT-004 and TEST-002. Builds on `docs/security/RBAC_AND_MODULE_SWITCH_AUDIT_REPORT.md`
and `docs/audits/BUSINESS_OPS_UPGRADE_AUDIT.md`.

## 1. What the audit found

| # | Finding | Effect before the fix |
|---|---|---|
| N1 | 26 outbox event types were recorded with no subscriber. 14 of them should notify people: `comment.reaction.added`, `attendance.temporary_location.requested`, `attendance.field_visit.completed`, `hrms.compoff.credited`, `hrms.compoff.expiring`, `hrms.leave.conflict_detected`, `hrms.leave.decided`, `hrms.leave.submitted`, `hrms.payroll.retro_decided`, `hrms.employee.offboarded`, `hrms.workforce.synced`, plus the generic `permissions.changed` family. | Those events were silently dropped. |
| N2 | Proof review recorded a generic `task.updated`. | Submitters got "Task updated" (or nothing), not the decision or the reason. |
| N3 | Voice-only comments have empty text when posted. | `comment_preview` was blank in emails, pushes and inbox rows. |
| N4 | `milestone.overdue` was dispatched as `resourceType: PROJECT`. | The dispatch guard could not drop alerts for milestones closed while the alert was queued (N5A-004). |
| N5 | `SELECTED_TEAMS` and `TEAM_LEADERS` only matched teams with `workspaceId = wsId`. | Organization-wide teams (`workspaceId = null`) never resolved (NOTIF-V2-TEAMS). |
| N6 | `employee.responsibilities.assigned`, `department.workload.exceeded` and `workspace.permission.changed` were registered `isImplemented: false` with no producer. | These alerts could never fire. |
| N7 | Join and invite templates used `{{user_name}}`, which the engine overwrites with the recipient's own name. | Admins read "Ravi joined Acme" where Ravi is themselves. |
| N8 | HR, HRMS and attendance notices had no module gate. | A member whose HRMS access was revoked, a guest, or a personal workspace could still receive or read HR alerts. |
| N9 | Proof `attachmentId`/`storageKey` values were not checked against the task (EVD-003). | A proof could reference another task's files, or another tenant's. |
| N10 | `retentionDays` was stored but nothing applied it (EVD-002). | Evidence was kept forever. |
| N11 | The web inbox sent `category: 'TASK_ASSIGNED'` for "Assigned to me". That category does not exist; the registry uses `ASSIGNMENT`. | The tab was always empty. |
| N12 | The web inbox had no acknowledge, mute, grouping, module or priority filters. Rows did not open in the right workspace. Colors were hardcoded. | The inbox lagged behind the bell popover and the Graphite tokens. |
| N13 | The department page used `.catch(() => [])` on four sections (DEPT-004). | A 403 or network error looked like "no members" or "no tasks". |
| N14 | The `tasks.ai_comment_transcribe` feature key was outside the platform "Voice transcription" set. | Turning voice transcription off, or pricing it, did not cover voice-comment transcripts. It also failed `ai-control-center.spec.ts`. |
| N15 | `cross-tenant-security.e2e-spec.ts` mocked Prisma with a hand-built module list (TEST-002). | It did not test the real app. |

Already handled, so not duplicated: suspend, reactivate, remove, role change and welcome notices to the member
themself go through `AccountNoticeService` (email, WhatsApp, in-app). `hrms.leave.decided` and
`hrms.leave.submitted` are already announced by `HrmsLeaveService` under `leave.decided` and `leave.requested`;
they are now aliases only, so nobody gets them twice.

## 2. What changed

### Backend
- **Engine** (`notification-engine.service.ts`):
  - New `registerLifecycleSubscriptions()`:
    - Reactions go to the comment author; your own reaction never notifies you.
    - Proof approved or rejected goes to the submitter and assignees, with the review note.
    - Field location requests and field visits go to the reporting and department manager.
    - Comp-off credited goes to the employee. Comp-off expiry goes to admins; dry runs are skipped.
    - Leave conflicts go to the reporting manager.
    - Retro pay decisions go to whoever raised the adjustment.
    - Offboarding goes to the manager and admins, never to the departing employee.
    - Workforce sync goes to the admin who ran it.
  - Direct map gains four entries: `workspace.membership.changed`, `workspace.permission.changed`, `employee.responsibilities.assigned` and `department.workload.exceeded`.
  - A direct add (`activationMethod: DIRECT`) is announced as `employee.joined_workspace`.
  - `comment_preview` uses the voice transcript when it is ready, otherwise `[Voice comment]`.
  - `milestone.overdue` is now a `MILESTONE` resource.
  - The workload sweep raises one alert per member per day. The threshold is `NOTIFICATION_WORKLOAD_THRESHOLD`, default 25 open tasks.
- **Registry**:
  - 11 new descriptors, and the 3 dormant ones activated.
  - Join and invite templates use `{{member_name}}`.
  - The milestone link is `/projects/{{project_id}}`.
  - New aliases: `comment.reaction.added`, `hrms.leave.decided` and `hrms.leave.submitted`.
- **Recipients**:
  - Teams: organization-shared teams count, unless PRIVATE. Their members are reached only through an active membership of this workspace. Teams of sibling workspaces never count.
  - The HR module gate (`hrModulesForEvent`, `checkHrModuleAccess`) runs at dispatch, at delivery re-check and at inbox read. It denies:
    - personal workspaces;
    - workspaces where the module is off;
    - guests, project collaborators and external clients;
    - members whose module access is set to false.
  - The workspace owner is always allowed. `leave.*` passes when either `hrms` or `attendance` is available.
  - `PERSONAL_ACCOUNT_EVENT_KEYS` behaviour is unchanged. Membership notices still reach a removed or archived member. They are still hidden from that workspace's inbox.
- **Producers**:
  - Invitations announce `employee.invited` to admins. The invitee's contact details are not in the payload.
  - Direct adds are flagged on `member.invitation.accepted`.
  - Module-access changes, permission overrides, guest conversion and archiving announce to the member.
  - A new reporting manager is told about their direct report.
  - Proof review records `task.proof.approved` or `task.proof.rejected`. The parallel `task.updated` is marked `suppressNotification`.
- **Evidence**:
  - `assertProofAttachmentsOnTask` (EVD-003) refuses any proof file or signature that is not a live attachment of the same task and workspace. The error is `PROOF_ATTACHMENT_NOT_ON_TASK`.
  - `TaskEvidenceRetentionService` plus `domain/evidence-retention.ts` (EVD-002). Report-only by default. With `EVIDENCE_RETENTION_MODE=apply` it:
    - soft-deletes the proof's attachment rows (files stay in storage);
    - redacts the location, signature and form values;
    - skips proofs that are SUBMITTED or CHANGES_REQUESTED (review hold).
- **Inbox API**: `module=HRMS` selects `hrms.*` and `leave.*` notices.
- **AI**: the "Voice transcription" feature set now covers every `*_transcribe` feature.

### Web
- `app/notifications/page.tsx` rewritten:
  - Server views, plus "Assigned to me" (`ASSIGNMENT`) and Reminders.
  - Module filter (now including Attendance and HR & payroll) and priority filter.
  - Notices about the same item are grouped.
  - Acknowledge and Mute buttons.
  - Clicking a row opens the item and switches workspace when needed, as the bell popover does.
  - Errors are shown instead of being swallowed. Graphite tokens only.
- `lib/notifications/inbox-query.ts` (new). `inbox.ts`: HR and field resource paths with no ids in the URL, and the new module filters.
- `app/settings/notifications/page.tsx`: tokens and copy.
- `app/departments/[departmentId]/page.tsx`: each failing section is reported (403, network or other) with a Retry button (DEPT-004).

### Mobile
- `features/notifications/logic.ts` gains `HRMS_LEAVE`, `HRMS_EXPENSE`, `HRMS_LOAN`, `HRMS_ROSTER` and `MILESTONE` targets. These go through the existing deep-link capability checks.
- Generated API types were regenerated.

### Tests
- Backend:
  - `test/unit/notification-member-lifecycle.spec.ts` (new, 17 tests).
  - Extended: `part08b-…proof-location-gates.spec.ts` (EVD-003 and the review event) and `ai-control-center.spec.ts`.
  - `test/e2e/cross-tenant-security.e2e-spec.ts` rewritten onto the real-database `AppModule` fixture (TEST-002).
- Web:
  - `tests/unit/notification-inbox-query.test.ts` (new).
  - Extended: `departments-normalize.test.ts`.
- Mobile: `tests/unit/part13-attendance/deep-links-and-notifications.test.ts` extended.

## 3. Verification (run after the final code edits)

| Check | Result |
|---|---|
| Backend `tsc -p tsconfig.build.json --noEmit` | 0 errors |
| Backend `nest build` | exit 0 (needs `NODE_OPTIONS=--max-old-space-size=6144`; without it the 8 GB machine runs out of heap) |
| Backend full unit suite (`--runInBand`) | 85/86 suites, 934/935 tests. The one failure asserted that `department.workload.exceeded` / `workspace.permission.changed` stay dormant; they now have producers, so the expectation was updated and the suite re-run: 10/10. No source change after the full run. |
| PG16 e2e (PostgreSQL 16.16, `task_management_hierarchy_test` / `*_test` DBs) | notification-engine-v2 12/12, prompt3-notifications 3/3, notification-management 5/5, module-switch-rbac-security 5/5, hierarchy-baseline 4/4, team-access 14/14, hrms-ecosystem 4/4, cross-tenant-security (rewritten) 12/12 — 59/59 |
| OpenAPI export → mobile `generate:api` → `check:api-drift` → `check:permissions-drift` | OK; OK; 306/306 |
| Web `tsc --noEmit` / `npm test` / `next build` | 0 errors / 245/245 (47 suites) / 111/111 pages |
| Mobile `lint` / `typecheck` / `jest --runInBand` | 0 errors (695 existing warnings, none new) / 0 errors / 66 passed + 12 env-gated skipped (1,120 passed, 72 skipped) |
| Signed-in browser walkthrough (built backend :4010 on `task_management_test`, Next dev :3010, in-app browser) | Owner assigns a task, reacts to the member's comment, sends back proof with a reason, turns off a module for the member; member inbox shows each notice with the right text, grouped under the task. "Assigned to me" returns the assignment. Needs acknowledgement → Acknowledge clears it. Mute → saved. Row click opens the task. After sign-in: 0 non-2xx API responses, 0 console errors. |

Not exercised in the browser: an HRMS notice (needs an HRMS employee record; covered by unit tests) and a cross-workspace switch (the inbox lists the active workspace only; the switch path is shared with the bell popover).

## 4. Not done / needs the owner

- **Dev database migrations**: `task_management_dev` has 6 pending migrations. The first, `20270110000000_remove_automations`, drops the automation tables with their data (DEC-273). `prisma migrate deploy` applies migrations in order, so running it on the dev database would delete that data. It was not run. The two migrations from this work (evidence rules v2, voice comments) are only additive. They were applied and rolled back on scratch `*_test` databases.
- **Retention apply mode**: it stays report-only until the owner sets `EVIDENCE_RETENTION_MODE=apply` on the server.
- **Workload threshold**: fixed per server through an environment variable. A per-workspace setting would need a settings field.
- **Admin-added members via an existing account**: these go through a normal invitation row, so they are announced as "accepted the invitation" rather than "joined".
