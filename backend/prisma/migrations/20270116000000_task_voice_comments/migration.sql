-- Voice comments (additive; existing comments keep transcript_status = 'NONE').
ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "voice_attachment_id" TEXT;
ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "voice_duration_seconds" INTEGER;
ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "transcript" TEXT;
ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "transcript_status" TEXT NOT NULL DEFAULT 'NONE';
