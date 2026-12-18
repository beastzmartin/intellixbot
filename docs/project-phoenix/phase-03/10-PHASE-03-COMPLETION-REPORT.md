# Phase 03 · 10 — Completion report (Master Execution Prompt 03)

Date 2026-12-15 · branch `fix/bugs-and-misc-improvements` · start HEAD `091cdaf` (+ uncommitted Phase 02) · changes
uncommitted, not deployed.

## A. Verdict

Most of PHX-012…019 had already been fixed by section 05 (`39bca8a`, released to the backend per `c3d0bc7`). This phase
re-ran that evidence, then looked for what it had not proven. It found and fixed three real defects:

1. **C05 grant/demotion race (PHX-013):** every role grant checked the actor's authority before its transaction and never
   again. A demotion, suspension or role edit committed in between did not stop the grant. Fixed with a row-lock fence
   and an in-transaction re-check.
2. **C06 suspension overwrote a removal (PHX-016):** `suspendMember` wrote `SUSPENDED` unconditionally, so a member removed
   meanwhile came back as "suspended" (and could then be reactivated). Fixed with a conditional update.
3. **PHX-018 admin entrypoint:** `migrate-local-storage-to-r2` loaded configuration without `validateEnvironment`. Fixed.

Also a message defect in C03: a verifier that lost to a resend was told "too many attempts" or "already used". It now
answers `OTP_REPLACED`.

**Scoped verdict: CONDITIONAL_GO** for the backend auth/RBAC scope. Conditions: deploy these changes, and keep native
Google sign-in disabled on mobile (it fails closed today) until an SDK with nonce support is approved. This says nothing
about overall platform readiness (Phase 01 verdict `NO_GO` stands for other areas).

## B. Findings

| Finding | Severity | Confirmed root cause | Current status | Test evidence | Release impact |
|---|---|---|---|---|---|
| PHX-012 | P0 | `ttl: 60` passed to throttler v5 (ms) → 60 ms window | **ALREADY_FIXED_VERIFIED** (S05) | `phx012-throttle-boundary.spec.ts` 7/7; `runtime-and-throttle.spec.ts` | none; per-container limit if scaled out |
| PHX-013 | P1 | delegation not checked on reset/org/invite paths (S05); **check-then-act without a lock (P03)** | **VERIFIED_FIXED** | S05 PHX-013 5/5; P03 C05 5/5 (HEAD 1/5) | deploy |
| PHX-014 | P1 | client type missing from restricted scope; parent/child gaps | **ALREADY_FIXED_VERIFIED** (S05) | S05 PHX-014 3/3 | none |
| PHX-015 | P1 | reactivation/conversion bypassed the seat boundary | **ALREADY_FIXED_VERIFIED** (S05) | S05 seat race (25 rounds), conversion test | none |
| PHX-016 | P1 | org cache eviction, suspended org, invite overwrite (S05); **suspension overwrote removal (P03)** | **VERIFIED_FIXED** | S05 PHX-016 8/8; P03 C06 2/2, C08 2/2, C09 1/1 | deploy |
| PHX-017 | P1 | resend race; optional Google nonce | **PARTIALLY_FIXED** | see A/B rows | mobile Google sign-in stays off |
| ├ PHX-017-A | | resend race (S05); misleading loser message (P03) | VERIFIED_FIXED | S05 3/3; P03 C03 25 rounds | deploy |
| └ PHX-017-B | | nonce optional for native login | backend VERIFIED_FIXED; mobile **BLOCKED** | P03 C04 2/2 (real signature check); unit 2 | SDK 13.3.1 cannot send a nonce |
| PHX-018 | P1 | `NODE_ENV` defaulted to development; **admin script skipped validation (P03)** | **VERIFIED_FIXED** | 8/8 real-process startup cases | deploy |
| PHX-019 | P2 | list/detail asymmetry; permanent creator access | **ALREADY_FIXED_VERIFIED** (S05) | S05 PHX-019 1/1 | owner runs the read-only creator query |

## C. Diagrams

Throttle: `THROTTLE_TTL=60 → ttl 60 (ms!)` **before**; `THROTTLE_TTL=60 s → ttlMs 60 000 → guard` **after**.
OTP replace, native nonce and authorization flow: see [03](03-AUTHENTICATION-HARDENING.md) and [01](01-IDENTITY-AND-AUTHORIZATION-ARCHITECTURE.md).

Grant, before and after this phase:

```
before:  check(actor) ───────────────► tx{ write grant }            demotion can commit in the gap
after:   check(actor) ─► tx{ lock actor rows FOR SHARE ─► forget cache ─► check(actor) ─► write grant }
```

## D–F. Matrices and concurrency

[02](02-PERMISSION-AND-DELEGATION-MATRIX.md) (actor × operation), [04](04-MEMBERSHIP-AND-SEAT-INTEGRITY.md)
(transitions), [08](08-CONCURRENCY-AND-SECURITY-TEST-EVIDENCE.md) (C01–C10).

## G. Changed files

| File | Finding | Before | After | Test |
|---|---|---|---|---|
| `backend/src/modules/rbac/services/authorization.service.ts` | PHX-013 | — | `lockActorAuthority(tx, actor, ctx)`: `FOR SHARE` on workspace, organization, actor memberships, actor roles; drops actor cache | C05 |
| `backend/src/modules/rbac/services/roles.service.ts` | PHX-013 | checks only before the transaction; bulk assign without transaction; reset/overrides did not touch a lockable row | `recheckUnderLock` in org create/update, workspace create/update/clone/reset, bulk assign, overrides; reset touches the role row, overrides touch the membership row | C05, S05 PHX-013 |
| `backend/src/modules/workspaces/services/workspaces.service.ts` | PHX-016 | unconditional `update` to SUSPENDED | `updateMany` on the checked status, 409 `MEMBERSHIP_CHANGED` otherwise | C06 |
| `backend/src/modules/auth/services/challenge.service.ts` | PHX-017-A | loser told attempts exceeded / already used | `closedWhileVerifying` reports `OTP_REPLACED` / `OTP_ALREADY_USED` from the row | C03 |
| `backend/src/scripts/migrate-local-storage-to-r2.ts` | PHX-018 | no env validation | `validate: validateEnvironment` | startup case 6 |
| `backend/test/e2e/phoenix-phase03-concurrency-postgres.e2e-spec.ts` (new) | all | — | C03–C06, C08, C09 on PostgreSQL | — |
| `backend/test/unit/phx012-throttle-boundary.spec.ts` (new) | PHX-012 | — | exact boundary with fake clock | — |
| `backend/test/e2e/auth-membership-permissions-postgres.e2e-spec.ts` | — | Jest 5 s default timed out | `jest.setTimeout(120_000)`; no assertion changed | — |

No migration, no dependency, no environment variable, no contract change.

## H. Build and tests

See [08](08-CONCURRENCY-AND-SECURITY-TEST-EVIDENCE.md#commands-and-results). Type-check after the final edit: `NODE_OPTIONS=--max-old-space-size=3584 npx tsc --noEmit` → exit 0, no errors (the default heap runs out of memory on this 8 GB machine). Web and mobile: no code changed, not re-run.

## I. Rollout

[09](09-CLIENT-COMPATIBILITY-AND-ROLLOUT.md): backend only, no migration, no env change; rollback safe.

## J. In plain words

- **Sign-in limits:** the request limit once lasted 60 thousandths of a second, so it did nothing. Since section 05 it
  lasts a full minute; this phase measured the exact moment it reopens.
- **Administrators exceeding their authority:** before section 05, a custom-role admin could hand out more than they
  had. This phase closed the last gap: an admin who is demoted while their change is being saved can no longer slip
  that change through.
- **Restricted users:** clients see only what was shared with them; guests need a proper conversion to become staff.
- **Paid seats:** every way of adding a person competes for the same seats; the last seat goes to exactly one.
- **Removed members:** lose access on the next request on any server. A suspension can no longer undo a removal.
- **OTP duplicates:** many "resend" taps send one code; the screen now says "replaced" when that is what happened.
- **Google on phones:** the server side is checked end to end with real signature checks. The phone app cannot do
  it yet because its Google library has no nonce support, so Google sign-in on phones stays switched off.

## K. Decisions and blockers

| # | Decision / blocker | Current behaviour | Recommendation | Blocks release? |
|---|---|---|---|---|
| FD-P3-1 | Approve a mobile Google SDK version that accepts a `nonce`, and configure Google client IDs | native Google sign-in refused (fail closed) | approve when native Google sign-in is wanted; then implement `/native/start` in `coordinator.ts` | no (feature stays off) |
| FD-P3-2 | Run the read-only creator query on production and decide per project | creators without membership lost access when section 05 shipped | owner reviews the list | no |
| FD-P3-3 | Shared rate-limit storage if the API is scaled beyond one container | per-container memory | approve Redis-backed throttler storage at that time | no (one container today) |

Environmental: no Redis server, no Docker, no devices, no provider sandboxes on this machine.

## L. Handoff to Master Prompt 04 (task lifecycle, approvals, evidence, client sign-off)

Preserve: `assertPermission` + `ProjectAccessService` / `readableTaskWhere` as the only read policies;
`RESTRICTED_MEMBER_TYPES` as the single restricted list; any new grant-like write (approver assignment, delegation of
approval rights) should use `recheckUnderLock` (or `lockActorAuthority`) like role grants; membership status changes
should be conditional on the status that was checked; invalidate permissions only after commit.
