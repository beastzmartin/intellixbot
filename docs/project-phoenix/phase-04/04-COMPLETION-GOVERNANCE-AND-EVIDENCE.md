# Phase 04 · 04 — Completion governance and evidence (PHX-021)

## Field matrix (`COMPLETION_RULE_FIELDS`, `changedCompletionRules`)

| Field | Omitted | Unchanged | Null | False / empty | Weakened | Strengthened / added | Authority to weaken |
|---|---|---|---|---|---|---|---|
| `requiresCompletionProof` | kept | ok | — | 403 if it was on | 403 | anyone who may edit | approval admin; else creator or lead, never the assignee |
| `completionProofType(s)`, `MinAttachments`, `Prompt`, `Mode` | kept | ok | 403 if proof on | 403 | 403 | ok | same |
| `completionEvidenceRules` | kept | ok (canonical compare) | 403 | `{}` → 403 | 403 | ok | same |
| `requiresLocationVerification` / `locationVerificationConfig` | kept | ok | 403 | 403 | moved point → 403 | ok | same |
| `requiresClientApproval` | kept | ok | — | 403 | 403 | ok | same |

All rows observed in section 06's `an assignee edits ordinary fields…` (re-run, passing). A rejected edit stores none of
its fields.

## Confirmed defect (C07): a stale save could loosen tightened rules

The check compares the request with the task **as read at the start of `updateTask`**, but the write stored the request's
rule fields unconditionally. Forced: the assignee's full-form save (proof `false`, as on their screen) was paused after
its check; a manager turned proof on; the save resumed.

| | Before (HEAD) | After |
|---|---|---|
| `requiresCompletionProof` afterwards | **false** (manager's rule lost) | true |
| Assignee's answer | 200 | 409 `TASK_VERSION_CONFLICT` |
| Ordinary save without rule fields | 200 | 200 (not version-bound) |

Fix: when the request carries any completion-rule field, the update is `WHERE id = … AND version = <checked version>`
(`tasks.service.ts`, `carriesRules`).

## Confirmed defect (C08): completion and proof rejection could both win

Readiness was evaluated, then DONE written on `{cycle, not DONE}` only; review claimed the proof row, then updated the task
unconditionally. Each could act on the other's "before" state.

| Forced order | Before (HEAD) | After |
|---|---|---|
| Rejection commits between completion's check and write | DONE with a REJECTED proof | not DONE; completion 409 `COMPLETION_CYCLE_CHANGED` (retryable), proof REJECTED |
| Completion commits while the rejection waits for the proof row | DONE with a REJECTED proof | DONE, proof SUBMITTED; review 409 `TASK_ALREADY_COMPLETED` |

Fix: completion's conditional write also requires `completionProofStatus` to be what readiness saw; review claims the
proof, updates the task only while it is open in the same cycle, and writes the activity, in one transaction.

## Location, reopen and cycles

Location rules are protected like the other rule fields and checked by `TaskLocationService` against the current cycle
(section 06, completion-engine suite 11/11). Reopen increments `completionCycle`, resets proof fields and an approved
client sign-off (`nextCompletionCycleData`); proofs of earlier cycles stay as history and cannot be reviewed
(`Only the newest proof of the current completion cycle`). GPS is what the device reports; it is not proof of presence.

## Open (C12) — see 05
