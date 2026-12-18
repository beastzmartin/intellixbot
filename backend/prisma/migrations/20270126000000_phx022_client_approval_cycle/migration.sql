-- PHX-022 (FD-P4-1): a client approval belongs to one completion cycle of its task. One nullable column, no default,
-- no backfill and no lock beyond the brief ALTER: existing rows keep NULL, which the backend reads as "cycle 1".
-- No data is changed or removed. Rollback: prisma/rollbacks/20270126000000_phx022_client_approval_cycle.down.sql
ALTER TABLE "client_approvals" ADD COLUMN "completion_cycle" INTEGER;
