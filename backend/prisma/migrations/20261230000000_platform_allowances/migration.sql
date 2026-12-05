-- Platform allowances: extra workspaces per owner and extra members per workspace beyond the free allowance.
CREATE TABLE "platform_allowance_grants" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "user_id" TEXT,
    "workspace_id" TEXT,
    "quantity" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "payment_id" TEXT,
    "reason" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "platform_allowance_grants_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "platform_allowance_grants_payment_id_key" ON "platform_allowance_grants"("payment_id");
CREATE INDEX "platform_allowance_grants_kind_user_id_idx" ON "platform_allowance_grants"("kind", "user_id");
CREATE INDEX "platform_allowance_grants_kind_workspace_id_idx" ON "platform_allowance_grants"("kind", "workspace_id");
