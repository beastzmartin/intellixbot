# Phase 04 · 06 — Checklist authorization and review (PHX-023)

## Who may send proof (section 06, unchanged)

The item's person; for an unassigned item, the people on the task; or a checklist manager. `approvalRequired` decides
only whether a review follows, never who may submit (`assertItemIsTheirs`, test `proof comes from the person the item
belongs to`).

## Confirmed defect (C10): reassignment racing a submission

`submitItemProof` checked the assignee on the item as read before it took the item lock, and did not look again. Forced:
a reassignment from Emma to Evan held the item row; Emma's proof waited for it; the reassignment committed.

| | Before (HEAD) | After |
|---|---|---|
| Emma's proof | **201, stored** on an item that is now Evan's | 409 `CHECKLIST_ITEM_CHANGED`, nothing stored |
| Evan's proof delivered twice at once | two submissions (versions 1 and 2) | one submission; the second answers `replayed: true` |
| Evan sends a different proof | new version | new version |

Fix: under the item lock the assignee and `approvalRequired` are read again and must match what was checked. An
identical re-delivery (same person, type, comment, data and files) while the newest submission is still in the state it
left the item is answered with that submission. After a rejection or a request for changes, or after the item was
reopened, the same content is a new version as before.

## Review queue and direct review (section 06, re-run)

A lead sees and reviews only their own reports' items, filtered in the query before paging (420 noise rows did not
push the lead's item off the list); a direct review of another team's item is 403; two reviews at once → one, the other
409 `CHECKLIST_ITEM_ALREADY_REVIEWED`.

Whether an item appears in a lead's queue is decided by whether the lead's team scope reaches the **task** (its
assignees and watchers, `teamReportUserSet`), not by the item's assignee. Reassigning an item without changing the
task's people therefore does not move it between queues. The two-manager reassignment scenario of the prompt was not
forced in this phase; whether the item assignee should decide the queue is listed as FD-P4-3.

## Addendum 2026-12-15 — review follows the item's assignee (owner decision FD-P4-3)

Decided: the review queue follows the item's current assignment as well as the task's people.

- Review and approve checks (`assertChecklistPermission` modes `review`/`approve`) see the task with the item's current
  assignee counted among its people (`withItemAssignee`, loaded the way the read policy loads it). Project, department
  and parent-task boundaries still apply; the review permission and its scope are unchanged, so an assignee gains no
  approval permission.
- `listReviewQueue` returns items of readable tasks and items assigned to the reader or their team, with the same
  predicate. A previous assignee no longer finds the item through it.
- Separation of duties: neither whoever sent the proof nor the item's assignee may approve it unless the workspace allows
  self-approval (workspace owner excepted, as before). 403 `CHECKLIST_SELF_APPROVAL_DISALLOWED`.
- A reassignment between authorisation and the review's row lock refuses the review: 409 `CHECKLIST_ITEM_CHANGED`.
  Proof from a previous assignee was already refused under the lock (C10).
- Managers and administrators keep the oversight their permissions give over the task's people (union, not replacement).

Evidence (PostgreSQL): `the review queue and the review follow the item assignee…` (on the old code the item is missing
from the queue and the review answers 403), `reassignment vs a review under way…` (held row lock, review refused, item
leaves the lead's and the previous assignee's queue, proof refused), `the person an item is assigned to does not approve
it…` (old code: 200).
