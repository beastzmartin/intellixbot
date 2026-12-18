-- Master Prompt 05 — offline sync gateway. Additive only: one new table, no existing data touched.
-- One row per (workspace, actor, client command id). It records the server outcome of a queued
-- offline command so a client that lost the response can learn what happened without re-running it.
CREATE TABLE "sync_operations" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "client_command_id" TEXT NOT NULL,
    "command_type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "payload_hash" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "outcome_code" TEXT,
    "message" TEXT,
    "result_type" TEXT,
    "result_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "captured_at" TIMESTAMP(3),
    "first_received_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "last_received_at" TIMESTAMP(3) NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "sync_operations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sync_operations_state_ck" CHECK ("state" IN ('ACCEPTED', 'CONFLICT', 'REJECTED')),
    CONSTRAINT "sync_operations_schema_ck" CHECK ("schema_version" >= 1),
    CONSTRAINT "sync_operations_attempts_ck" CHECK ("attempts" >= 1),
    CONSTRAINT "sync_operations_result_ck" CHECK ("state" <> 'ACCEPTED' OR ("result_type" IS NOT NULL AND "result_id" IS NOT NULL))
);

CREATE UNIQUE INDEX "sync_operations_client_key" ON "sync_operations" ("workspace_id", "actor_id", "client_command_id");
CREATE INDEX "sync_operations_workspace_state_idx" ON "sync_operations" ("workspace_id", "state", "last_received_at");

ALTER TABLE "sync_operations" ADD CONSTRAINT "sync_operations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;
ALTER TABLE "sync_operations" ADD CONSTRAINT "sync_operations_actor_fk" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE;
