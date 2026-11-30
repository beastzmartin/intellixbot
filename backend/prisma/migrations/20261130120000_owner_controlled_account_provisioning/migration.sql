-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "alternate_phone" TEXT;

-- AlterTable
ALTER TABLE "invitations" ADD COLUMN     "access_config" TEXT,
ADD COLUMN     "access_expires_at" TIMESTAMP(3),
ADD COLUMN     "activation_method" TEXT,
ADD COLUMN     "idempotency_key" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'INVITATION',
ADD COLUMN     "membership_id" TEXT,
ADD COLUMN     "provisioned_user_id" TEXT;

-- AlterTable
ALTER TABLE "workspace_memberships" ADD COLUMN     "account_type" TEXT,
ADD COLUMN     "allowed_login_methods" TEXT;

-- CreateIndex
CREATE INDEX "invitations_provisioned_user_id_idx" ON "invitations"("provisioned_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "invitations_workspace_id_idempotency_key_key" ON "invitations"("workspace_id", "idempotency_key");
