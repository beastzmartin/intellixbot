# Phase 03 · 05 — Distributed authorization revocation (PHX-016)

## Cache ownership

| Cache | Where | Lifetime | Validity check on every read |
|---|---|---|---|
| Effective permission matrix | `AuthorizationService.matrixCache` (per process) | 15 s | Redis `authz:wsver:<ws>` + `authz:uver:<ws>:<user>`; if Redis is configured but down, PostgreSQL `workspaces.permission_revision` + `workspace_memberships.permission_revision` |
| Security context | `secCtxCache` (per process) | 15 s | same |
| Local generation counter | `invalidations` map | process | a read that started before an invalidation never stores its result |

Pub/Sub (`atmp:authz:invalidate`) only speeds up eviction; correctness rests on the version check, so a lost
message cannot keep an old grant alive.

## Commit ordering

All role, membership and override writers call `invalidateAndNotify` / `invalidateOrganizationCache` **after**
their transaction commits (inspected: `roles.service.ts`, `workspaces.service.ts`, `organizations.service.ts`,
`finalizeLifecyclePostCommit`). Version bumps therefore never precede the data they describe. Suspension also bumps
`permission_revision` inside its own transaction.

## Evidence

| Scenario | Instances | Redis | Steps | Result |
|---|---|---|---|---|
| S05 remove one grant from a role | A, B (two `AuthorizationService` objects, one PostgreSQL) | shared double / down | warm both → edit role on A → decide on A and B | both refuse the removed key, keep the others — PASS |
| S05 downgrade one member | A, B | double / down | warm → `updateMemberRole` on A | both refuse — PASS |
| S05 org role edit and org suspension | A, B | double / down | warm → edit org role → suspend org member | both follow — PASS |
| **C07** warm caches, committed revocation | as above (S05) | — | — | PASS |
| **C08** stale read finishing after a commit (P03) | B's database read is held after it returned old rows; A commits a downgrade | double / down | release B, then decide on B and A | B never keeps the old grant; unrelated `task.read` still allowed — PASS (also PASS on HEAD: the version design already handled it) |
| **C09** rollback (P03) | A, B | double | trigger forces failure inside `updateWorkspaceRole` | nothing stored, revision unchanged, both instances unchanged — PASS |
| **C10** restricted-project grant removed while cached (S05 PHX-019) | one | — | remove former creator's last grant | list, detail and batch all refuse — PASS |

## Sessions and realtime

A valid access token never proves membership: `JwtAuthGuard` checks the session row and every protected call goes
through `assertPermission` on the current matrix. Suspension writes a `permissions.changed` outbox event; the realtime
gateway uses it to refresh or drop workspace rooms. Only the affected workspace is touched; memberships elsewhere
continue (S05 notification text and lifecycle tests). Socket room eviction was not re-tested in this phase.

## Not verified

- A real Redis server and two separate OS processes (no Redis binary or Docker on this Mac). The Redis double
  implements `mget`/`incr` with shared state, which is the part correctness depends on.
- Behaviour with several API containers in production (only one runs today).
