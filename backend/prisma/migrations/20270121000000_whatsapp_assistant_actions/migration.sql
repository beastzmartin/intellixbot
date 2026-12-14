-- WhatsApp assistant, phase 3 (DEC-364): one new table and one nullable column. No data is changed or removed.
-- Rollback: prisma/rollbacks/20270121000000_whatsapp_assistant_actions.down.sql
CREATE TABLE "whatsapp_assistant_actions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "channel_key" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "instruction" TEXT NOT NULL,
    "draft_json" TEXT NOT NULL DEFAULT '{}',
    "choice_json" TEXT,
    "prompt" TEXT NOT NULL,
    "prompted_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "source_event_id" TEXT NOT NULL,
    "last_event_id" TEXT NOT NULL,
    "result_type" TEXT,
    "result_id" TEXT,
    "result_title" TEXT,
    "result_ref" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_assistant_actions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "whatsapp_assistant_actions_source_event_id_key" ON "whatsapp_assistant_actions"("source_event_id");
CREATE INDEX "whatsapp_assistant_actions_user_id_channel_key_created_at_idx" ON "whatsapp_assistant_actions"("user_id", "channel_key", "created_at");
CREATE INDEX "whatsapp_assistant_actions_state_expires_at_idx" ON "whatsapp_assistant_actions"("state", "expires_at");
CREATE INDEX "whatsapp_assistant_actions_workspace_id_idx" ON "whatsapp_assistant_actions"("workspace_id");

ALTER TABLE "whatsapp_assistant_actions" ADD CONSTRAINT "whatsapp_assistant_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "whatsapp_assistant_actions" ADD CONSTRAINT "whatsapp_assistant_actions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lets an outside action create an idea at most once, as tasks.idempotency_key already does for tasks
ALTER TABLE "workspace_ideas" ADD COLUMN "source_key" TEXT;
CREATE UNIQUE INDEX "workspace_ideas_source_key_key" ON "workspace_ideas"("source_key");
