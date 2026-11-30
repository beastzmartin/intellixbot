-- AlterTable
ALTER TABLE "workspace_ideas" ADD COLUMN     "approval_request_id" TEXT,
ADD COLUMN     "archived_at" TIMESTAMP(3),
ADD COLUMN     "assign_department_members" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "assignee_id" TEXT,
ADD COLUMN     "attachment_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "comment_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "conversion_after_days" INTEGER,
ADD COLUMN     "conversion_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "conversion_claimed_at" TIMESTAMP(3),
ADD COLUMN     "conversion_error" TEXT,
ADD COLUMN     "conversion_mode" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "conversion_next_attempt_at" TIMESTAMP(3),
ADD COLUMN     "conversion_options" TEXT,
ADD COLUMN     "conversion_owner_id" TEXT,
ADD COLUMN     "conversion_reminder_sent_at" TIMESTAMP(3),
ADD COLUMN     "conversion_scheduled_at" TIMESTAMP(3),
ADD COLUMN     "conversion_state" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "converted_at" TIMESTAMP(3),
ADD COLUMN     "converted_by_id" TEXT,
ADD COLUMN     "department_id" TEXT,
ADD COLUMN     "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "project_id" TEXT,
ADD COLUMN     "requires_approval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "review_status" TEXT NOT NULL DEFAULT 'NONE',
ADD COLUMN     "reviewer_id" TEXT,
ADD COLUMN     "stage_id" TEXT,
ADD COLUMN     "suggestion_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'WORKSPACE',
ADD COLUMN     "vote_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "idea_stages" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#6366f1',
    "description" TEXT,
    "position" DOUBLE PRECISION NOT NULL,
    "wip_limit" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idea_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_departments" (
    "idea_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,

    CONSTRAINT "idea_departments_pkey" PRIMARY KEY ("idea_id","department_id")
);

-- CreateTable
CREATE TABLE "idea_votes" (
    "idea_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_votes_pkey" PRIMARY KEY ("idea_id","user_id")
);

-- CreateTable
CREATE TABLE "idea_comments" (
    "id" TEXT NOT NULL,
    "idea_id" TEXT NOT NULL,
    "author_id" TEXT NOT NULL,
    "parent_id" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'COMMENT',
    "suggestion_status" TEXT,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "idea_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_reactions" (
    "idea_id" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_reactions_pkey" PRIMARY KEY ("target_id","user_id","emoji")
);

-- CreateTable
CREATE TABLE "idea_followers" (
    "idea_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_followers_pkey" PRIMARY KEY ("idea_id","user_id")
);

-- CreateTable
CREATE TABLE "idea_activities" (
    "id" TEXT NOT NULL,
    "idea_id" TEXT NOT NULL,
    "actor_id" TEXT,
    "action" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idea_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_view_preferences" (
    "workspace_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "preferences" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idea_view_preferences_pkey" PRIMARY KEY ("workspace_id","user_id")
);

-- CreateIndex
CREATE INDEX "idea_stages_workspace_id_position_idx" ON "idea_stages"("workspace_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "idea_stages_workspace_id_key_key" ON "idea_stages"("workspace_id", "key");

-- CreateIndex
CREATE INDEX "idea_departments_department_id_idx" ON "idea_departments"("department_id");

-- CreateIndex
CREATE INDEX "idea_votes_created_at_idx" ON "idea_votes"("created_at");

-- CreateIndex
CREATE INDEX "idea_comments_idea_id_kind_created_at_idx" ON "idea_comments"("idea_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "idea_comments_parent_id_idx" ON "idea_comments"("parent_id");

-- CreateIndex
CREATE INDEX "idea_reactions_idea_id_idx" ON "idea_reactions"("idea_id");

-- CreateIndex
CREATE INDEX "idea_followers_user_id_idx" ON "idea_followers"("user_id");

-- CreateIndex
CREATE INDEX "idea_activities_idea_id_created_at_idx" ON "idea_activities"("idea_id", "created_at");

-- CreateIndex
CREATE INDEX "workspace_ideas_workspace_id_deleted_at_archived_at_stage_i_idx" ON "workspace_ideas"("workspace_id", "deleted_at", "archived_at", "stage_id", "position");

-- CreateIndex
CREATE INDEX "workspace_ideas_workspace_id_visibility_idx" ON "workspace_ideas"("workspace_id", "visibility");

-- CreateIndex
CREATE INDEX "workspace_ideas_workspace_id_department_id_idx" ON "workspace_ideas"("workspace_id", "department_id");

-- CreateIndex
CREATE INDEX "workspace_ideas_workspace_id_last_activity_at_idx" ON "workspace_ideas"("workspace_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "workspace_ideas_conversion_state_conversion_scheduled_at_idx" ON "workspace_ideas"("conversion_state", "conversion_scheduled_at");

-- CreateIndex
CREATE INDEX "workspace_ideas_linked_task_id_idx" ON "workspace_ideas"("linked_task_id");

-- CreateIndex
CREATE INDEX "workspace_ideas_approval_request_id_idx" ON "workspace_ideas"("approval_request_id");

-- AddForeignKey
ALTER TABLE "workspace_ideas" ADD CONSTRAINT "workspace_ideas_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "idea_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_departments" ADD CONSTRAINT "idea_departments_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_votes" ADD CONSTRAINT "idea_votes_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_comments" ADD CONSTRAINT "idea_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "idea_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_reactions" ADD CONSTRAINT "idea_reactions_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_followers" ADD CONSTRAINT "idea_followers_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "idea_activities" ADD CONSTRAINT "idea_activities_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "workspace_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "workspace_ideas" ADD COLUMN     "discussion_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "priority_rank" INTEGER NOT NULL DEFAULT 2;

-- Backfill existing ideas (board columns are assigned on first use of each workspace)
UPDATE "workspace_ideas" SET "last_activity_at" = "updated_at";
UPDATE "workspace_ideas" SET "priority_rank" = CASE "priority" WHEN 'LOW' THEN 1 WHEN 'HIGH' THEN 3 WHEN 'URGENT' THEN 4 ELSE 2 END;
UPDATE "workspace_ideas" SET "archived_at" = "updated_at" WHERE "status" = 'ARCHIVED';
UPDATE "workspace_ideas" SET "conversion_state" = 'SUCCEEDED', "converted_at" = "updated_at" WHERE "linked_task_id" IS NOT NULL;

-- Custom roles that could already create ideas keep the everyday actions that creating used to cover
INSERT INTO "permissions" ("id", "key", "name", "category")
SELECT gen_random_uuid()::text, v.key, v.name, 'IDEA'
FROM (VALUES
  ('idea.share', 'Share Ideas'),
  ('idea.collaborate', 'Vote and Comment on Ideas'),
  ('idea.suggest', 'Suggest on Ideas'),
  ('idea.promote', 'Promote Ideas to Tasks'),
  ('idea.schedule', 'Schedule Idea Conversions')
) AS v(key, name)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "role_id", "permission_id", "scope", "granted")
SELECT gen_random_uuid()::text, rp."role_id", np."id", rp."scope", true
FROM "role_permissions" rp
JOIN "permissions" op ON op."id" = rp."permission_id" AND op."key" = 'idea.create'
JOIN "roles" r ON r."id" = rp."role_id" AND r."is_system_role" = false
CROSS JOIN "permissions" np
WHERE rp."granted" = true
  AND np."key" IN ('idea.share', 'idea.collaborate', 'idea.suggest', 'idea.promote', 'idea.schedule')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
