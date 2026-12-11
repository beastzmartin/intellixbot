# Member Lifecycle Upgrade — Engineering Report (DEC-350)

- **Date**: 2026-12-11
- **Scope**: the 14 findings of [COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md](./COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md), re-checked against the current code, across `backend/`, `web-frontend/`, `mobile-frontend/` and `contracts/api/`.
- **State**: uncommitted on `feat/mobile-app`, not deployed. No database migration. No production data touched.

---

## 1. Executive summary

Every finding was reproduced against the current code before it was changed. Ten were confirmed and fixed. Two had already been fixed, partly or fully, by earlier work (P0-3 had a scheduled sweep; P1-3 had a second link parser the audit missed). One needs an owner decision (P1-5, member self-service: DEC-337 records "not offered to members for now"). One was confirmed and fixed in a narrower form (P2-2).

The two security-relevant changes are:

- **Consent (P0-2)**: an administrator can no longer join someone who already has an account to a workspace. "Add now" for an existing account now creates a pending invitation that the person accepts or declines. Brand-new accounts created by an administrator keep the existing "add by number" flow, because no existing identity is enrolled there.
- **Seat capacity (P0-4)**: the seat check now runs inside the transaction that writes the membership, on every path that takes a seat. 20 people accepting one reusable link at the same time, with 2 seats free, produce exactly 2 members (real PostgreSQL test).

Departure now releases paid module seats, workspace teams, task watchers and the remembered workspace in the same transaction (P0-3, P2-3), while tasks, comments, approvals and audit history stay. A returning member gets exactly the access of their new invitation, not their old one (P1-4).

## 2. Architecture: before and after

| Concern | Before | After |
|---|---|---|
| Seat rule | Counted in 3 places with slightly different code; checked only before creating an invitation and when provisioning a new account | One helper, `workspaces/services/seat-capacity.helper.ts` (`resolveWorkspaceSeatLimit`, `assertSeatAvailableTx`, `withSerializableRetry`), called inside the writing transaction |
| Acceptance concurrency | SERIALIZABLE transaction; a serialization failure was reported as "already processed" | Same isolation, plus a per-workspace advisory lock and a bounded retry from a fresh snapshot; refusals are explained (`SUBSCRIPTION_SEAT_LIMIT_REACHED` or `INVITATION_ALREADY_PROCESSED`) |
| Existing-account provisioning | `DIRECT` scraped the raw token from the invitation URL and accepted on the person's behalf | Always a pending invitation (`EXISTING_USER_INVITED`); acceptance needs the person's own verified identity |
| Departure | `cleanupWorkspaceOperationalStateTx` cleared departments, projects, reporting lines, delegations | Also module seats, workspace-scoped team memberships, task watchers, the remembered workspace, and optional open-task unassignment; voluntary leave keeps a `REMOVED` membership row like an administrator removal (it used to delete the row) |
| Reactivation | `REMOVED` row updated with role and some fields; module access, scopes, guest permissions, eligibility and permission overrides could survive | Every access field is rebuilt from the invitation; old per-member overrides are deleted; `permissionRevision` incremented |
| Ownership transfer | Unconditional write; guests could receive ownership | Write is conditional on the current owner and an active recipient inside the transaction; guests, collaborators and client accounts are refused |
| "My work" | Dashboard counted assigned-or-owned; `/my-tasks` showed assigned-to-me | One definition, `tasks/domain/my-work-scope.ts`, used by the dashboard and by the new `mineMode=MY_WORK` list filter |
| Web module visibility before hydration | Permissive (`true` for most modules) | Fails closed (`isModuleVisibleInContext`) |

A full lifecycle orchestrator service (one class owning every transition) was **not** introduced. The transition rules now live in two shared helpers (seat capacity and departure cleanup) that every path calls, which removes the duplicated logic the audit pointed at without rewriting `InvitationsService`, `AccountProvisioningService` and `WorkspacesService`. Moving the remaining transitions behind one state-machine class is listed under remaining work.

## 3. Membership lifecycle

```mermaid
stateDiagram-v2
  [*] --> DRAFT: admin saves account, no link sent (no seat)
  [*] --> INVITED: admin creates account and sends link (takes a seat, locked)
  [*] --> PendingInvitation: invitation to a new or existing account (no row, no seat)
  DRAFT --> INVITED: resend / activate now (seat checked, locked)
  INVITED --> ACTIVE: person proves contact and accepts (reuses the reserved seat)
  PendingInvitation --> ACTIVE: person accepts (seat checked in the same transaction)
  PendingInvitation --> [*]: declined / revoked / expired
  ACTIVE --> SUSPENDED: admin suspends (seat kept; scheduled sweep releases module seats)
  SUSPENDED --> ACTIVE: admin restores
  ACTIVE --> REMOVED: admin removes or member leaves (module seats, teams, watchers released)
  SUSPENDED --> REMOVED: admin removes
  REMOVED --> ACTIVE: new invitation accepted (access rebuilt from the invitation, seat checked)
```

Invalid transitions that are now refused: accepting into a suspended membership (`MEMBERSHIP_SUSPENDED`, unchanged), leaving a workspace you are not in or already left (`NOT_A_MEMBER`), promoting a draft that changed meanwhile (`ACCOUNT_NOT_PENDING`), transferring ownership that changed meanwhile (`OWNERSHIP_TRANSFER_CONFLICT`).

## 4. Activation sequence (P0-1)

```mermaid
sequenceDiagram
  participant P as Person (web /activate)
  participant A as AccountActivationService
  participant L as LoginService
  participant I as InvitationsService
  P->>A: preview(token)
  A-->>P: workspace, inviter, channels
  P->>A: start(token, EMAIL) / verify(code)
  A->>L: complete(user, EMAIL_OTP)
  L-->>P: MFA required | phone gate | session
  alt phone gate (email-only person, policy requires a verified mobile)
    P->>L: phone-gate send / verify (PhoneGateStep)
    L-->>P: session (accountAlreadyExisted carried through)
  end
  opt new account with setupPassword
    P->>P: choose password
  end
  P->>I: accept(invitationId, token)
  I->>I: verified recipient, seat check, membership write (one transaction)
  I-->>P: membership active -> switch workspace
```

Mobile ends the activation flow when verification answers with the phone gate or MFA and tells the person to sign in, where the existing sign-in handles that step, and then join from Received invitations. Activation invitations already appear there. The global phone-verification policy was not weakened.

## 5. Seat transaction (P0-4)

1. Resolve the limit outside the transaction (entitlements, or the legacy `member_limit` column).
2. In the transaction: `pg_advisory_xact_lock(hashtext('ws_seats:<id>'))`.
3. If the person, or the pending membership being adopted, already holds ACTIVE/INVITED, no new seat is needed.
4. Otherwise count ACTIVE + INVITED; refuse at the limit.
5. Write the membership. On PostgreSQL serialization failure (P2034) the whole transaction is retried (up to 6 attempts, jittered backoff) from a fresh snapshot.

Billing semantics are unchanged and taken from the existing code: ACTIVE and INVITED hold a seat; DRAFT, SUSPENDED, DEACTIVATED, DECLINED and REMOVED do not.

## 6. Offboarding

| Relationship | Administrator removal | Voluntary leave |
|---|---|---|
| Membership row | `REMOVED` (kept) | `REMOVED` (kept; previously deleted) |
| Employee record | `TERMINATED` (kept) | same |
| Module seats in this workspace | released | released |
| Department / project memberships, role assignments, reporting lines, approval delegations | removed (unchanged) | same |
| Workspace-scoped team memberships | removed | removed |
| Organization-wide teams | kept (removed only when leaving the organization) | kept |
| Task watchers in this workspace | removed | removed |
| Open task assignments | kept by default; `reassignTasksToUserId` (eligible active member) or new `unassignOpenTasks` | kept (a member cannot reassign work) |
| Completed tasks, comments, approvals, audit log | kept | kept |
| Remembered workspace | moved to another active workspace, or cleared | same; the response includes `nextWorkspaceId` |
| Pending approval seats | repaired after commit (unchanged) | same |

## 7. Authorization and capability matrix (changed surfaces only)

| Action | Who | Server check |
|---|---|---|
| Leave workspace | any member who is not the owner | membership exists and is not `REMOVED`/`DECLINED`; owner refused (`OWNER_TRANSFER_REQUIRED`) |
| Remove member, unassign open tasks | `workspace.members.remove` + manage-member rules | unchanged; handoff target must be an active, task-eligible member |
| Create account for an existing person | `invitation.create` | always becomes an invitation |
| Accept invitation | the verified recipient (or holder of a reusable link's token) | unchanged, plus seat check |
| Transfer ownership | current owner, recent authentication | recipient active and not guest/collaborator/client; conditional write |
| Module access per member | `workspace.members` admin paths | backend keeps only keys in `ALL_WORKSPACE_MODULES` (unchanged) |

## 8. Web and mobile parity

| Capability | Web | Mobile |
|---|---|---|
| Activation with phone gate | inline `PhoneGateStep`, then password, then join | hand-off to sign-in, then Received invitations |
| Activation and invitation links | `/activate`, `/invitations/accept` | `parseAccountLink`, signed-out and signed-in (already present) |
| Invitation inbox from notifications and account center | `/account?tab=invitations` | invitation notifications open Received invitations |
| Leave workspace | Account center › My workspaces; `/workspaces` (now with confirmation) | Switch workspace › Manage |
| Module access per member | backend list | workspace `enabledModules` + member's existing keys, all 19 registry modules known |
| Fail-closed module visibility | `isModuleVisibleInContext` | already fail-closed (`contextStore` confirmed scope) |
| "My work" list | chip and `?mine=MY_WORK` | not changed (mobile My Work screen keeps its own query) |

## 9. Bug resolution register

| ID | Sev | Status | Root cause (confirmed) | Resolution | Regression test | Verified |
|---|---|---|---|---|---|---|
| P0-1 | P0 | Confirmed, fixed | `/activate` treated the phone-gate outcome as a failure | Web `PhoneGateStep` shared with login; mobile hand-off | web `member-lifecycle.test.ts`; mobile `part15/accountFlows.test.ts` (email-only gate), `member-lifecycle.test.ts` | Unit only; not run in a browser |
| P0-2 | P0 | Confirmed, fixed | `addExisting` accepted the invitation server-side with a scraped token | Removed; existing accounts always get an invitation | backend `tasks-postgres.e2e-spec.ts` (updated case) | Passed on PostgreSQL |
| P0-3 | P0 | Partially resolved before; fixed | `releaseInactive` sweep existed but ran only on the scheduler; departure left seats until then | Released in the departure transaction; audit script for history | `member-lifecycle-postgres.e2e-spec.ts` | Passed on PostgreSQL |
| P0-4 | P0 | Confirmed, fixed | No seat check on acceptance; drafts promoted without one; org check phone-only | Shared transactional seat guard + retry; draft promotion locked; email in org duplicate check | 20-way concurrent acceptance, adoption, draft race | Passed on PostgreSQL |
| P1-1 | P1 | Confirmed, fixed | Link without token | `/account?tab=invitations` | web test | Unit |
| P1-2 | P1 | Confirmed (UI only), fixed | Backend allowed leaving; no reachable UI for members | Leave in account center and mobile switcher | web + mobile tests, backend e2e | Unit + PostgreSQL |
| P1-3 | P1 | Already resolved | Audit read `deepLinkParser.ts` only; `parseAccountLink` handles both links | None; production universal-link host is a blocked dependency (see §14) | existing `part15/accountFlows.test.ts` | Existing tests pass |
| P1-4 | P1 | Confirmed (wider than reported), fixed | Reactivation also kept stale `moduleAccess`, `scopedProjectIds` and permission overrides | All access fields rebuilt; overrides cleared | `member-lifecycle-postgres.e2e-spec.ts` | Passed on PostgreSQL |
| P1-5 | P1 | Requires owner decision | DEC-337: payslips, expenses and helpdesk are not offered to members "for now"; HRMS notices already skip members without `hrms.view` | Invitation notification routing fixed on mobile; no MY_HR area built | mobile test | Unit |
| P1-6 | P1 | Confirmed, fixed | Hardcoded 15-module list | Server `enabledModules` + existing keys + full registry | mobile test | Unit |
| P1-7 | P1 | Confirmed, fixed | Permissive fallback | `isModuleVisibleInContext` fails closed | web test | Unit |
| P2-1 | P2 | Partly confirmed, fixed | Settings shown to everyone; Leave had no confirmation and showed on personal workspaces. Create Workspace is not a bug: standalone creation needs no permission server-side | Settings guarded; Leave confirmed | web test | Unit |
| P2-2 | P2 | Confirmed, fixed (narrowed) | Two definitions of "mine" | Shared `my-work-scope.ts`; `mineMode=MY_WORK`; dashboard card links to it | web test; backend typecheck | Unit; counts not compared on live data |
| P2-3 | P2 | Confirmed, fixed | Teams, watchers, remembered workspace untouched | Departure transaction extended; optional unassign | `member-lifecycle-postgres.e2e-spec.ts` | Passed on PostgreSQL |

Also found and fixed: concurrent ownership transfers could both write; guests could receive ownership; the reassignment helper recorded the departing person as the assigner.

## 10. Database integrity report

No schema migration was needed. All changes use existing columns.

`npm run members:integrity-audit` (dry run by default; `-- --apply` to correct) reports per workspace: departed members' module seats, suspended members' module seats, departed team memberships and watchers, duplicate open invitations per contact, owners without an active membership, workspaces over the legacy seat column, and stale remembered workspaces. `--apply` corrects only departed seats and stale remembered workspaces, one transaction per workspace, with an audit-log row; a second run finds nothing (verified on the test database). It has **not** been run on production.

## 11. API contract changes (additive)

- `RemoveOrDeactivateMemberDto.unassignOpenTasks?: boolean` (new; cannot be combined with `reassignTasksToUserId`, `TASK_HANDOFF_CONFLICT`).
- `GET …/tasks` `mineMode` accepts `MY_WORK`; `meta.scopeCounts.MY_WORK` added.
- `POST /workspaces/{id}/leave` response adds `nextWorkspaceId` (not in the OpenAPI schema; response bodies are untyped there).
- `POST /people/accounts` with `activationMethod: DIRECT` for an existing account now answers `outcome: EXISTING_USER_INVITED`, `memberId: null` (was `ADDED`). This is the behavioural change clients must know about.
- New problem codes: `RECIPIENT_NOT_ELIGIBLE_OWNER`, `OWNERSHIP_TRANSFER_CONFLICT`, `TASK_HANDOFF_CONFLICT`, `TASK_HANDOFF_INVALID`, `TASK_HANDOFF_INELIGIBLE`, `NOT_A_MEMBER`, `ALREADY_ORGANIZATION_MEMBER`.
- `contracts/api/openapi.json` re-exported; `mobile-frontend/src/api/generated/openapi.ts` regenerated (`check:api-drift` OK).

## 12. Test execution report

See `.ai/PROGRESS.md` (DEC-350) for the exact commands and counts.

## 13. Migration and rollback

- No migration. Rolling back is a code revert; no data shape changed.
- Behaviour that does not revert by itself: seats released and memberships left after deploy stay released (correct under the old code too).
- Deploy order: backend first (web and mobile changes are additive and tolerate the old backend, except the activation phone-gate step, which only appears when the backend returns it, as it already does).
- After deploy, owner runs `npm run members:integrity-audit:prod` (dry run) in the backend container, reviews, then decides on `-- --apply`.

## 14. Release readiness: CONDITIONAL GO

Go for the backend and mobile changes once committed and reviewed, based on: backend typecheck clean, 8/8 new PostgreSQL lifecycle tests, updated provisioning test passing, unit/integration suites (see PROGRESS), mobile typecheck/lint/drift/1,294 tests.

Conditions:

1. Web was verified by typecheck, unit tests and build only; the activation phone-gate step and the Leave dialog were not exercised in a browser against a backend.
2. The production integrity audit must be run as a dry run and reviewed before any `--apply`.
3. Clients that relied on `DIRECT` joining an existing account immediately (scripts, the web "Add now" path) now get an invitation instead. Confirm this is the intended product behaviour (it is the audit's P0-2 requirement).

Remaining work and blocked items:

- **P1-5 (owner decision)**: whether members get payslips, expenses, policies and HR helpdesk self-service. DEC-337 says not for now; nothing was built.
- **Universal links (blocked)**: mobile accepts `https://app.atmp.io/...` only; the production web domain and the iOS/Android association files are not configured (native projects pending REL-BLK-001).
- **Real-time revocation**: existing `permissions.changed` outbox events and `invalidateAndNotify` were reused; no new socket disconnect or outbox work was done.
- **Lifecycle orchestrator**: transitions still live in three services; a single state-machine class is a follow-up refactor.
- **Mobile My Work**: not switched to `mineMode=MY_WORK`.
- **Pending invitations sent by a departing administrator** stay valid; whether they should be revoked is a policy question.
