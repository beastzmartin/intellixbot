-- Advanced Project Management, Project Teams, Departments & Client Portal Migration

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "account_type" TEXT NOT NULL DEFAULT 'INTERNAL';

ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "progress_status" TEXT NOT NULL DEFAULT 'NOT_STARTED',
  ADD COLUMN IF NOT EXISTS "task_assignment_policy" TEXT NOT NULL DEFAULT 'ANY_WORKSPACE_MEMBER',
  ADD COLUMN IF NOT EXISTS "allowed_assignee_user_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "allowed_assignee_dept_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "client_portal_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "progress_calculation_mode" TEXT NOT NULL DEFAULT 'AUTOMATIC';

ALTER TABLE "project_members"
  ADD COLUMN IF NOT EXISTS "custom_permissions" TEXT;

ALTER TABLE "project_departments"
  ADD COLUMN IF NOT EXISTS "membership_mode" TEXT NOT NULL DEFAULT 'DYNAMIC',
  ADD COLUMN IF NOT EXISTS "selected_user_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "responsibilities" TEXT;

ALTER TABLE "project_activities"
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT;

ALTER TABLE "project_attachments"
  ADD COLUMN IF NOT EXISTS "comment_id" TEXT,
  ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "version_number" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "version_group_id" TEXT,
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "download_enabled" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "tasks"
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "requires_client_approval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "client_approval_status" TEXT NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS "is_client_request" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "requested_by_client_id" TEXT;

ALTER TABLE "milestones"
  ADD COLUMN IF NOT EXISTS "deliverables" TEXT,
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "requires_client_approval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "client_approval_status" TEXT NOT NULL DEFAULT 'NOT_REQUESTED';

ALTER TABLE "task_comments"
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT;

ALTER TABLE "task_attachments"
  ADD COLUMN IF NOT EXISTS "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  ADD COLUMN IF NOT EXISTS "visible_client_ids" TEXT,
  ADD COLUMN IF NOT EXISTS "download_enabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "milestone_dependencies" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL,
  "predecessor_id" TEXT NOT NULL,
  "successor_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "milestone_dependencies_predecessor_id_fkey" FOREIGN KEY ("predecessor_id") REFERENCES "milestones"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "milestone_dependencies_successor_id_fkey" FOREIGN KEY ("successor_id") REFERENCES "milestones"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "milestone_dependencies_predecessor_id_successor_id_key" ON "milestone_dependencies"("predecessor_id", "successor_id");
CREATE INDEX IF NOT EXISTS "milestone_dependencies_project_id_idx" ON "milestone_dependencies"("project_id");

CREATE TABLE IF NOT EXISTS "project_bookmarks" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_bookmarks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_bookmarks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_bookmarks_project_id_user_id_key" ON "project_bookmarks"("project_id", "user_id");
CREATE INDEX IF NOT EXISTS "project_bookmarks_user_id_workspace_id_idx" ON "project_bookmarks"("user_id", "workspace_id");

CREATE TABLE IF NOT EXISTS "project_recent_views" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "viewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_recent_views_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_recent_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_recent_views_project_id_user_id_key" ON "project_recent_views"("project_id", "user_id");
CREATE INDEX IF NOT EXISTS "project_recent_views_user_id_viewed_at_idx" ON "project_recent_views"("user_id", "viewed_at");

CREATE TABLE IF NOT EXISTS "project_notification_preferences" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
  "email_enabled" BOOLEAN NOT NULL DEFAULT true,
  "whatsapp_enabled" BOOLEAN NOT NULL DEFAULT false,
  "frequency" TEXT NOT NULL DEFAULT 'INSTANT',
  "events_json" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_notification_preferences_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_notification_preferences_project_id_user_id_key" ON "project_notification_preferences"("project_id", "user_id");

CREATE TABLE IF NOT EXISTS "project_progress_histories" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'MANUAL',
  "previous_progress" DOUBLE PRECISION NOT NULL,
  "new_progress" DOUBLE PRECISION NOT NULL,
  "previous_progress_status" TEXT,
  "new_progress_status" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_progress_histories_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "project_progress_histories_project_id_created_at_idx" ON "project_progress_histories"("project_id", "created_at");

CREATE TABLE IF NOT EXISTS "project_comments" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "parent_comment_id" TEXT,
  "content" TEXT NOT NULL,
  "content_format" TEXT NOT NULL DEFAULT 'MARKDOWN',
  "visibility" TEXT NOT NULL DEFAULT 'INTERNAL_ONLY',
  "visible_client_ids" TEXT,
  "is_pinned" BOOLEAN NOT NULL DEFAULT false,
  "is_edited" BOOLEAN NOT NULL DEFAULT false,
  "edited_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "project_comments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_comments_parent_comment_id_fkey" FOREIGN KEY ("parent_comment_id") REFERENCES "project_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "project_comments_project_id_created_at_idx" ON "project_comments"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "project_comments_project_id_visibility_idx" ON "project_comments"("project_id", "visibility");

CREATE TABLE IF NOT EXISTS "project_comment_mentions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "comment_id" TEXT NOT NULL,
  "mentioned_user_id" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_comment_mentions_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "project_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_comment_mentions_mentioned_user_id_fkey" FOREIGN KEY ("mentioned_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_comment_mentions_comment_id_mentioned_user_id_key" ON "project_comment_mentions"("comment_id", "mentioned_user_id");

CREATE TABLE IF NOT EXISTS "project_comment_reactions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "comment_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "emoji" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_comment_reactions_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "project_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_comment_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_comment_reactions_comment_id_user_id_emoji_key" ON "project_comment_reactions"("comment_id", "user_id", "emoji");

CREATE TABLE IF NOT EXISTS "project_comment_reads" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "project_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "last_read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "project_comment_reads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_comment_reads_project_id_user_id_key" ON "project_comment_reads"("project_id", "user_id");

CREATE TABLE IF NOT EXISTS "clients" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "client_type" TEXT NOT NULL DEFAULT 'COMPANY',
  "name" TEXT NOT NULL,
  "company_name" TEXT,
  "email" TEXT,
  "phone_number" TEXT,
  "contact_person" TEXT,
  "designation" TEXT,
  "avatar_url" TEXT,
  "logo_url" TEXT,
  "internal_notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "user_id" TEXT,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "archived_at" TIMESTAMP(3),
  "deleted_at" TIMESTAMP(3),
  CONSTRAINT "clients_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "clients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "clients_workspace_id_status_idx" ON "clients"("workspace_id", "status");
CREATE INDEX IF NOT EXISTS "clients_workspace_id_email_idx" ON "clients"("workspace_id", "email");

CREATE TABLE IF NOT EXISTS "client_contacts" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "user_id" TEXT,
  "full_name" TEXT NOT NULL,
  "email" TEXT,
  "phone_number" TEXT,
  "designation" TEXT,
  "avatar_url" TEXT,
  "is_primary" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "client_contacts_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_contacts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_contacts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "client_contacts_client_id_status_idx" ON "client_contacts"("client_id", "status");

CREATE TABLE IF NOT EXISTS "project_clients" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "contact_id" TEXT,
  "user_id" TEXT,
  "project_role" TEXT NOT NULL DEFAULT 'EXTERNAL_CLIENT',
  "status" TEXT NOT NULL DEFAULT 'INVITED',
  "permissions_json" TEXT NOT NULL,
  "notification_frequency" TEXT NOT NULL DEFAULT 'INSTANT',
  "receive_whatsapp_updates" BOOLEAN NOT NULL DEFAULT false,
  "receive_email_updates" BOOLEAN NOT NULL DEFAULT true,
  "last_active_at" TIMESTAMP(3),
  "added_by" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "project_clients_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_clients_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_clients_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "project_clients_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "client_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "project_clients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_clients_project_id_client_id_contact_id_key" ON "project_clients"("project_id", "client_id", "contact_id");
CREATE INDEX IF NOT EXISTS "project_clients_project_id_status_idx" ON "project_clients"("project_id", "status");
CREATE INDEX IF NOT EXISTS "project_clients_user_id_status_idx" ON "project_clients"("user_id", "status");

CREATE TABLE IF NOT EXISTS "client_invitations" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "contact_id" TEXT,
  "full_name" TEXT,
  "company_name" TEXT,
  "email" TEXT,
  "phone_number" TEXT,
  "project_role" TEXT NOT NULL DEFAULT 'EXTERNAL_CLIENT',
  "permissions_json" TEXT NOT NULL,
  "personal_message" TEXT,
  "delivery_channels" TEXT NOT NULL DEFAULT 'LINK',
  "delivery_status" TEXT NOT NULL DEFAULT 'PENDING',
  "delivery_error" TEXT,
  "provider_message_id" TEXT,
  "token_hash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMP(3) NOT NULL,
  "invited_by" TEXT NOT NULL,
  "accepted_by_user_id" TEXT,
  "accepted_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "client_invitations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_invitations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_invitations_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_invitations_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "client_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "client_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "client_invitations_accepted_by_user_id_fkey" FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "client_invitations_project_id_status_idx" ON "client_invitations"("project_id", "status");
CREATE INDEX IF NOT EXISTS "client_invitations_token_hash_idx" ON "client_invitations"("token_hash");

CREATE TABLE IF NOT EXISTS "client_approvals" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "client_id" TEXT,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'AWAITING_CLIENT_APPROVAL',
  "requested_by_id" TEXT NOT NULL,
  "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewed_by_user_id" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "feedback" TEXT,
  "supporting_file_ids" TEXT,
  "submission_count" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "client_approvals_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_approvals_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "client_approvals_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "client_approvals_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "client_approvals_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "client_approvals_project_id_status_idx" ON "client_approvals"("project_id", "status");
CREATE INDEX IF NOT EXISTS "client_approvals_entity_type_entity_id_idx" ON "client_approvals"("entity_type", "entity_id");

CREATE TABLE IF NOT EXISTS "client_approval_histories" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "approval_id" TEXT NOT NULL,
  "actor_id" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "comment" TEXT,
  "supporting_file_ids" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "client_approval_histories_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "client_approvals"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "client_approval_histories_approval_id_created_at_idx" ON "client_approval_histories"("approval_id", "created_at");

CREATE TABLE IF NOT EXISTS "client_notification_delivery_logs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspace_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "client_id" TEXT NOT NULL,
  "recipient_user_id" TEXT,
  "channel" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "frequency" TEXT NOT NULL DEFAULT 'INSTANT',
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "provider_message_id" TEXT,
  "error_message" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "deduplication_key" TEXT UNIQUE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "client_notification_delivery_logs_project_id_created_at_idx" ON "client_notification_delivery_logs"("project_id", "created_at");
