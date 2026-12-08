-- AlterTable
ALTER TABLE "automation_runs" ALTER COLUMN "version_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "automation_webhooks" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "rule_id" TEXT NOT NULL,
    "secret_sealed" TEXT NOT NULL,
    "secret_hint" TEXT NOT NULL,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_received_at" TIMESTAMP(3),
    "rejected_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_webhooks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_credentials" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "header_name" TEXT,
    "value_sealed" TEXT NOT NULL,
    "hint" TEXT NOT NULL,
    "created_by_id" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "automation_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_webhooks_rule_id_key" ON "automation_webhooks"("rule_id");

-- CreateIndex
CREATE INDEX "automation_webhooks_workspace_id_idx" ON "automation_webhooks"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_credentials_workspace_id_name_key" ON "automation_credentials"("workspace_id", "name");

-- AddForeignKey
ALTER TABLE "automation_webhooks" ADD CONSTRAINT "automation_webhooks_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_credentials" ADD CONSTRAINT "automation_credentials_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

