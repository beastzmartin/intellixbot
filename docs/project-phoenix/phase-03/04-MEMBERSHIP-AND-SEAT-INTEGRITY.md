# Phase 03 · 04 — Membership and seat integrity (PHX-015, PHX-016 lifecycle)

## Seat rules in the code today (not changed in this phase)

- The limit is per **workspace**: `EntitlementsService.forWorkspace(id).limits.seats` (`null` = unlimited).
- Seats held = memberships with status `ACTIVE` or `INVITED` (pending invitations reserve a seat).
- Guests, collaborators and external clients: counted by the same status rule; the guest → member conversion keeps the
  seat it already holds (zero delta) and clears guest overrides (section 05 decision).
- Suspended members do **not** hold a seat; reactivation needs one.
- Personal workspaces have no seat limit.
- One boundary for every writer: each seat decision locks and **writes the workspace row** inside the transaction
  (section 05), so a SERIALIZABLE invitation acceptance that read an older seat count is rejected by PostgreSQL and
  retried.

## Transition matrix

| Transition | Seat delta | Authority | Transaction boundary | Result (evidence) |
|---|---|---|---|---|
| New invitation accepted | +1 (if not already INVITED) | token holder; org/workspace active | SERIALIZABLE + workspace-row write | S05 seat race ✔ |
| Existing active member opens a reusable link | 0 | — | no write; link not used up | S05 `an open link changes nothing…` ✔ |
| Suspended member opens an invitation | refused `MEMBERSHIP_SUSPENDED` | — | re-read inside SERIALIZABLE tx | S05 ✔ |
| Reactivate suspended member | +1 | `workspace.members.suspend` | workspace-row write | S05 seat race ✔ |
| Guest → member conversion | 0 (keeps seat), overrides cleared | `workspace.members.manage_roles`, only while ACTIVE, never admin targets | same | S05 `conversion keeps the seat…` ✔ |
| Account provisioning / people directory add | +1 | people permissions | workspace-row write | S05 seat race ✔ |
| Suspend member | −1 | `workspace.members.suspend`, not owner, not INVITED/DRAFT/REMOVED | **conditional on the status that was checked (new)** | P03 C06 ✔ |
| Remove member | −1 | `workspace.members.remove` | own transaction | unchanged |
| Organization suspension | blocks new activation via invitation | org owner / platform | re-read in acceptance | S05 `organization invitations respect…` ✔ |

## Concurrency results

| Scenario | Initial state | Concurrent operations | Invariant | Observed | Result |
|---|---|---|---|---|---|
| C01 last paid seat (S05) | limit reached minus one | invitation acceptance, reactivation, conversion, provisioning … six at once, 25 rounds | ≤ limit committed seats | exactly one transition per round; never above the limit | PASS |
| C06 suspension vs removal (P03) | ACTIVE member; removal holds the row | `suspendMember` reads ACTIVE, waits on the lock, removal commits | removed person never becomes SUSPENDED | `MEMBERSHIP_CHANGED`, row stays `REMOVED` | PASS (HEAD: FAIL — overwritten to SUSPENDED) |
| C06 control | ACTIVE member | two suspensions at once | one end state | `SUSPENDED` | PASS |
| C06 suspension vs invitation acceptance | — | acceptance re-reads membership inside SERIALIZABLE; a suspension that commits first makes it retry and refuse | no ACTIVE row after a committed suspension | covered by S05 (`MEMBERSHIP_SUSPENDED`) + serialization | PASS (by construction; no new forced interleaving) |

## Idempotency and rollback

- Repeating an accepted invitation: link status / use count checked again inside the SERIALIZABLE transaction (S05).
- A failed seat transition writes nothing: the seat check and the membership write are one transaction.
- C09 (P03): a role update forced to fail half way by a database trigger leaves role grants, workspace
  `permission_revision` and every instance's decision unchanged.

## Not changed

Billing plans, seat counting rules and invitation reservation semantics are exactly as before. No migration.
