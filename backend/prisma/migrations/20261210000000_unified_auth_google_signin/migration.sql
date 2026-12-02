-- Add Google profile display name and avatar URL metadata to OAuthAccount
ALTER TABLE "oauth_accounts" ADD COLUMN IF NOT EXISTS "display_name" TEXT;
ALTER TABLE "oauth_accounts" ADD COLUMN IF NOT EXISTS "avatar_url" TEXT;
