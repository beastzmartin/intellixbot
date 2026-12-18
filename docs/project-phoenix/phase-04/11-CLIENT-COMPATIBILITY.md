# Phase 04 · 11 — Client compatibility

| Change | Web | Mobile | AI / WhatsApp / automation |
|---|---|---|---|
| Rule-carrying save that lost a race: 409 `TASK_VERSION_CONFLICT` | `AdvancedAddTaskModal` and `useTaskCompletionAction` already recognise the code (from `expectedVersion`) — not checked in a browser | `editor/editSave.ts` and the offline service already recognise it | do not send rule fields |
| Completion lost to a proof review: 409 `COMPLETION_CYCLE_CHANGED` (`retryable: true`) | existing code, shown as an error | existing code | WhatsApp "complete" answers with the error text |
| Proof review after completion: 409 `TASK_ALREADY_COMPLETED` | existing code | existing code | — |
| Checklist proof on an item that changed: 409 `CHECKLIST_ITEM_CHANGED` | new code, generic error display | generic error display | — |
| Identical checklist proof twice: 201 with `replayed: true` | same body as before plus a flag | offline queue resend no longer adds a version | — |
| Create whose checklist fails: no task (was: task without checklist) | error shown; retry with the same key now creates it | same | same |

No request field was added or removed; the live backend keeps accepting every request current web and mobile builds
send. No web or mobile code was changed in this phase, and no browser or device was opened.

Rollout: backend only, no migration, no environment change. Rollback restores the four races but touches no data.

## Addendum 2026-12-15

No request field added or removed. Responses that can now appear in more cases, all with existing codes:
`CLIENT_APPROVAL_STALE` (answer to an earlier-cycle request; the portal shows the message), `COMPLETION_CYCLE_CHANGED`
(completion vs a rule or sign-off change; web `useTaskCompletionAction` and mobile `ProofPanel` already refresh on it),
`CHECKLIST_ITEM_CHANGED` (now also on review), `CHECKLIST_SELF_APPROVAL_DISALLOWED` (now also for the item's assignee),
`MILESTONE_CLIENT_APPROVAL_REQUIRED` (now also when a request arrives during completion). A creation that asks for a
repeat rule or reminders can now fail as a whole instead of succeeding without them. Rollout needs the migration (10)
before the backend; web and mobile need no change.
