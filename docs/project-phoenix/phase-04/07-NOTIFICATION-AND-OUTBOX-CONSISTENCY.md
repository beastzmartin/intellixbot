# Phase 04 · 07 — Notification and outbox consistency

| Event | Written | Dispatched | Evidence |
|---|---|---|---|
| Approval request created (CREATION/ASSIGNMENT hold) | inside the task's transaction (request + audit) | after commit by the outbox worker | lifecycle `worked case…`: request audit 1, assignment events 0 while held |
| `task.assignee.added` | after commit, only for people actually on the task; held people at release, once | outbox | `a held assignment… announced once when approved` |
| `client.approval.decided` | inside the decision transaction | outbox | one per decision (C05) |
| `checklist.created`, `checklist_item.added` for a new task | after the task's commit (phase 04: from `afterNewTaskChecklists`, unchanged otherwise) | realtime/activity | lifecycle suite |
| Proof reviewed | after the review transaction commits | outbox | completion-engine suite |
| Checklist proof replay (phase 04) | nothing new | — | C10 |

A rolled-back creation (C02) leaves no task and therefore no assignment event or notification. The outbox worker
claims each event once with a conditional `PENDING → PUBLISHED` update (`outbox.service.ts`); provider delivery (WhatsApp, email, push) is at-least-once from the worker's side and is
not claimed to be exactly-once. Not re-tested in this phase: real providers, worker restarts.

## Addendum 2026-12-15 — retries, duplicate workers and restarts (tested, no code change)

Tested on PostgreSQL with two independent worker instances (own in-memory state, shared database):

- Two outbox workers polling the same events at once: one claim wins; the assignee is notified once.
- A worker stopped after delivering but before recording it (`PROCESSING`, older than the 2-minute lease): another
  worker recovers and re-runs the event; the delivery's idempotency key (`deliv:…:<eventId>`) keeps it to one
  notification.
- A worker stopped after claiming, before delivering: recovered and delivered once.
- Two reminder workers on one due reminder, and a re-run after a stop before it was marked processed: one in-app
  delivery (occurrence key `trem:<reminderId>`). The reminder worker has no row claim, so both workers may write a
  delivery log line; the person is reminded once. Provider sends (WhatsApp) stay at-least-once from the worker's side.

These tests pass on the previous code as well: they confirm existing behaviour, they do not prove a fix.
