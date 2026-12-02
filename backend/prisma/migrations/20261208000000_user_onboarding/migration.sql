-- Resumable onboarding progress and idempotent workspace creation. Additive only.
ALTER TABLE "workspaces" ADD COLUMN "creation_key" TEXT;
CREATE UNIQUE INDEX "workspaces_creation_key_key" ON "workspaces"("creation_key");

ALTER TABLE "user_workspace_states" ADD COLUMN "checklist_dismissed_at" TIMESTAMP(3);

CREATE TABLE "user_onboardings" (
    "user_id" TEXT NOT NULL,
    "track" TEXT,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "current_step" TEXT NOT NULL DEFAULT 'WELCOME',
    "completed_steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "skipped_steps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "draft" JSONB,
    "workspace_id" TEXT,
    "first_action_type" TEXT,
    "first_action_id" TEXT,
    "first_action_title" TEXT,
    "locked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_onboardings_pkey" PRIMARY KEY ("user_id")
);
CREATE INDEX "user_onboardings_workspace_id_idx" ON "user_onboardings"("workspace_id");
ALTER TABLE "user_onboardings" ADD CONSTRAINT "user_onboardings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_onboardings" ADD CONSTRAINT "user_onboardings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE SET NULL ON UPDATE CASCADE;
