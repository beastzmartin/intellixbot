-- Groq integration, Part 02: voice intelligence. ADDITIVE ONLY.

-- The catalog check allowed only TEXT and TRANSCRIPTION, so a real Groq model list (which also lists speech and
-- moderation models) could not be synced. Widened, never narrowed: existing rows are all TEXT or TRANSCRIPTION.
ALTER TABLE "ai_models" DROP CONSTRAINT IF EXISTS "ai_models_kind_check";
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_kind_check"
  CHECK ("kind" IN ('TEXT', 'TRANSCRIPTION', 'SPEECH', 'MODERATION'));

-- Voice comments: timestamps, original machine transcript, language, edit attribution, retry bookkeeping
ALTER TABLE "task_comments"
  ADD COLUMN IF NOT EXISTS "transcript_segments" TEXT,
  ADD COLUMN IF NOT EXISTS "transcript_language" TEXT,
  ADD COLUMN IF NOT EXISTS "transcript_original" TEXT,
  ADD COLUMN IF NOT EXISTS "transcript_edited_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "transcript_edited_by" TEXT,
  ADD COLUMN IF NOT EXISTS "transcript_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "transcript_updated_at" TIMESTAMP(3);
