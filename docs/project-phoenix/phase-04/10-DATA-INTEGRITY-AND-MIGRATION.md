# Phase 04 · 10 — Data integrity and migration

No migration in this phase. Existing constraints relied on: unique `(workspace_id, idempotency_key)` on tasks;
conditional writes on approval requests, client approvals, completion proofs and checklist submissions; item row locks.

## Read-only checks for production (owner runs them; nothing is changed)

```sql
-- Tasks whose checklist write may have failed after commit (old code): created with a checklist request but none stored.
-- Not detectable from data alone; look for 'Dependency link … was not saved' warnings in backend logs instead.

-- Completed tasks of the current cycle whose newest proof is rejected or needs changes (C08 outcome)
SELECT t.id, t.task_key, t.completion_cycle, p.status
FROM tasks t JOIN task_statuses s ON s.id = t.status_id
JOIN LATERAL (SELECT status FROM task_completion_proofs x WHERE x.task_id = t.id AND x.completion_cycle = t.completion_cycle
              ORDER BY version DESC LIMIT 1) p ON true
WHERE s.category = 'DONE' AND t.deleted_at IS NULL AND p.status IN ('REJECTED', 'CHANGES_REQUESTED');

-- Checklist submissions by someone other than the item's current assignee (C10 outcome; reassignments also explain some)
SELECT s.id, s.checklist_item_id, s.submitted_by_id, i.assigned_user_id
FROM checklist_item_submissions s JOIN checklist_items i ON i.id = s.checklist_item_id
WHERE i.assigned_user_id IS NOT NULL AND s.submitted_by_id <> i.assigned_user_id;

-- Identical consecutive checklist submissions (double deliveries before the replay rule)
SELECT checklist_item_id, submitted_by_id, count(*) FROM checklist_item_submissions
GROUP BY checklist_item_id, submitted_by_id, proof_type, comment, proof_data, attachments HAVING count(*) > 1;
```

A hit is not automatically wrong (a legitimate reassignment or a deliberate resend look the same); each needs review.
Historical completed tasks are not re-judged against today's rules.

## Migration `20270126000000_phx022_client_approval_cycle` (done 2026-12-15, FD-P4-1)

```sql
ALTER TABLE "client_approvals" ADD COLUMN "completion_cycle" INTEGER;
```

- Additive and nullable, no default, no backfill, no data rewritten or removed. On PostgreSQL 16 this is a catalogue-only
  change (no table rewrite).
- Existing rows keep `NULL`, read as cycle 1 (see 05 for why not "as before").
- Applied with `prisma migrate deploy` to `phoenix_p04_test`; it must follow `20270125000000_phx011_workspace_map_allowance`
  (Phase 02), both uncommitted.
- Index: the sign-off query filters by `(entity_type, entity_id)` (existing index
  `client_approvals_entity_type_entity_id_idx`, confirmed with `EXPLAIN`) and then by cycle over the few rows of one
  task. No new index.
- Rollback: `prisma/rollbacks/20270126000000_phx022_client_approval_cycle.down.sql` drops only the column, after the
  backend has been rolled back. The earlier backend ignores the column, so it can also simply stay.
- Deploy order: migration (backed up first by `deploy-backend.sh`), then backend. A backend that writes the column must
  not run before the migration.

Read-only check after deploy (the owner may run it on production; it changes nothing): reopened tasks whose stored
sign-off is not "not requested" but that have no answer of their current cycle yet. Their stored sign-off came from
earlier answers and is recalculated at the next request, answer or reopen.

```sql
SELECT t.id, t.completion_cycle, t.client_approval_status
FROM tasks t
WHERE t.deleted_at IS NULL AND t.completion_cycle > 1 AND t.client_approval_status <> 'NOT_REQUESTED'
  AND NOT EXISTS (SELECT 1 FROM client_approvals ca
                  WHERE ca.entity_type = 'TASK' AND ca.entity_id = t.id AND ca.completion_cycle = t.completion_cycle);
```
