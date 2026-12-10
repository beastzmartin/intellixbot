-- Rollback for 20270116000000_task_voice_comments. Drops voice comment links and transcripts
-- (the audio files stay as task attachments). Back up task_comments first.
ALTER TABLE "task_comments" DROP COLUMN IF EXISTS "transcript_status";
ALTER TABLE "task_comments" DROP COLUMN IF EXISTS "transcript";
ALTER TABLE "task_comments" DROP COLUMN IF EXISTS "voice_duration_seconds";
ALTER TABLE "task_comments" DROP COLUMN IF EXISTS "voice_attachment_id";
