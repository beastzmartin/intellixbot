-- Automation Studio Part 7: governance controls, templates, central spending limits (DEC-250..DEC-252)

CREATE TABLE "automation_controls" (
    "scope_key" TEXT NOT NULL,
    "workspace_id" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "platform_settings" JSONB NOT NULL DEFAULT '{}',
    "execution_paused" BOOLEAN NOT NULL DEFAULT false,
    "execution_paused_by" TEXT,
    "execution_paused_reason" TEXT,
    "execution_paused_at" TIMESTAMP(3),
    "spend_paused" BOOLEAN NOT NULL DEFAULT false,
    "spend_paused_reason" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "automation_controls_pkey" PRIMARY KEY ("scope_key"),
    -- The GLOBAL row has no workspace; every other row is keyed by its workspace id
    CONSTRAINT "automation_controls_scope_check" CHECK (
      ("scope_key" = 'GLOBAL' AND "workspace_id" IS NULL) OR ("scope_key" = "workspace_id")),
    CONSTRAINT "automation_controls_paused_by_check" CHECK (
      "execution_paused_by" IS NULL OR "execution_paused_by" IN ('PLATFORM', 'WORKSPACE'))
);
CREATE UNIQUE INDEX "automation_controls_workspace_id_key" ON "automation_controls"("workspace_id");
ALTER TABLE "automation_controls" ADD CONSTRAINT "automation_controls_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "automation_templates" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "workspace_id" TEXT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "definition" JSONB NOT NULL,
    "placeholders" JSONB NOT NULL DEFAULT '[]',
    "required_modules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PUBLISHED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "built_in" BOOLEAN NOT NULL DEFAULT false,
    "source_rule_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "automation_templates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "automation_templates_scope_check" CHECK (
      ("scope" = 'GLOBAL' AND "workspace_id" IS NULL) OR ("scope" = 'WORKSPACE' AND "workspace_id" IS NOT NULL)),
    CONSTRAINT "automation_templates_status_check" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'))
);
CREATE INDEX "automation_templates_scope_status_category_idx" ON "automation_templates"("scope", "status", "category");
CREATE INDEX "automation_templates_workspace_id_status_idx" ON "automation_templates"("workspace_id", "status");
-- One key per scope (NULL workspace ids are distinct in a plain unique index)
CREATE UNIQUE INDEX "automation_templates_global_key" ON "automation_templates"("key") WHERE "scope" = 'GLOBAL';
CREATE UNIQUE INDEX "automation_templates_workspace_key" ON "automation_templates"("workspace_id", "key") WHERE "scope" = 'WORKSPACE';
ALTER TABLE "automation_templates" ADD CONSTRAINT "automation_templates_workspace_id_fkey"
  FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Central spending owner: limits it did not have (justified in DEC-252)
ALTER TABLE "wallet_spend_controls"
  ADD COLUMN "daily_limit_minor" INTEGER,
  ADD COLUMN "max_per_run_minor" INTEGER,
  ADD COLUMN "rule_budgets" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "warn_at_percents" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "wallet_spend_controls" ADD CONSTRAINT "wallet_spend_controls_limits_check" CHECK (
  ("daily_limit_minor" IS NULL OR "daily_limit_minor" >= 0) AND ("max_per_run_minor" IS NULL OR "max_per_run_minor" >= 0));

-- Analytics and retention read runs by finish time and holds by settlement time
CREATE INDEX "automation_runs_workspace_id_finished_at_idx" ON "automation_runs"("workspace_id", "finished_at");
CREATE INDEX "wallet_holds_workspace_id_scope_settled_at_idx" ON "wallet_holds"("workspace_id", "scope", "settled_at");
