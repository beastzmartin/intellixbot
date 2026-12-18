# 09 — Phase 02 completion report

**Date:** 2026-12-14. **Base:** `47d2774`. **State:** uncommitted, not pushed, not deployed.

**Verdict:** all twelve findings are fixed and tested on a real database. The security gate for this scope is met **in the code**. It is met for customers only after the backend is deployed with its migration.

## Findings

| Finding | Status | Finding | Status |
|---|---|---|---|
| PHX-001 | VERIFIED_FIXED | PHX-007 | VERIFIED_FIXED |
| PHX-002 | VERIFIED_FIXED | PHX-008 | VERIFIED_FIXED |
| PHX-003 | VERIFIED_FIXED | PHX-009 | VERIFIED_FIXED |
| PHX-004 | VERIFIED_FIXED | PHX-010 | VERIFIED_FIXED |
| PHX-005 | VERIFIED_FIXED | PHX-011 | VERIFIED_FIXED (weekly per workspace, owner decision) |
| PHX-006 | VERIFIED_FIXED | PHX-039 | VERIFIED_FIXED |

## Acceptance criteria

All criteria of section 30 are PASS, with the evidence in documents 02 and 05. Notes:

- "Reset and expiry behaviour": a workspace's week starts on Monday at 00:00 UTC, the platform's day at 00:00 UTC. Workspace counters older than 90 days are removed by the existing location clean-up.
- "Required approval protection is preserved": covered by `task-lifecycle-approvals-postgres`.
- "Authorized retry" for HR documents: covered at service level.

## What changed for people

- Work in private projects no longer shows up in numbers, names or lists for people outside them.
- Administrators outside a private project will see **lower totals** on dashboards, departments and the overview. That is the correction, not lost data.
- Only people with `audit.export` can download the activity feed.
- A closed report stays closed, and sharing it again makes a new link.
- Assigned employees can see their own time on a task.

## Release order

1. Commit and push (see the note on the public repository in document 08).
2. Deploy the backend; the migration runs with it.
3. Release the web app. It works with either backend version.

## For master prompt 03 (authentication, roles, delegation, membership)

Keep these as the only places that decide access: `assertTaskReadable`, `readableTaskWhere`, `resolveProjectBoundary`, `ProjectAccessService`, `assertTaskReferencesInWorkspace`. New lists and totals should use `readableTaskWhere` under `AND` before counting. Section 05 already did much of prompt 03 (PHX-012 to PHX-019), so start by checking that code the way this phase checked section 04: on real data, not on mocks.
