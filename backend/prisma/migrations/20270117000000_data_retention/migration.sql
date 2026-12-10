-- Data retention (DEC-344): additive tables only. Rollback: prisma/rollbacks/20270117000000_data_retention.down.sql
-- CreateTable
CREATE TABLE "data_retention_runs" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "cycle_key" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "cutoffs_json" TEXT NOT NULL,
    "items_json" TEXT NOT NULL DEFAULT '[]',
    "planned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "export_id" TEXT,
    "exported_at" TIMESTAMP(3),
    "notice_sent_at" TIMESTAMP(3),
    "delete_after" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_retention_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_export_packages" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "run_id" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'BUILDING',
    "range_label" TEXT NOT NULL,
    "manifest_json" TEXT,
    "manifest_sha256" TEXT,
    "file_count" INTEGER NOT NULL DEFAULT 0,
    "total_bytes" BIGINT NOT NULL DEFAULT 0,
    "requested_by_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ready_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_export_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_monthly_summaries" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "user_id" TEXT,
    "month" TEXT NOT NULL,
    "record_count" INTEGER NOT NULL,
    "present_days" INTEGER NOT NULL,
    "late_days" INTEGER NOT NULL,
    "half_days" INTEGER NOT NULL,
    "absent_days" INTEGER NOT NULL,
    "leave_days" INTEGER NOT NULL,
    "holiday_days" INTEGER NOT NULL,
    "weekly_off_days" INTEGER NOT NULL,
    "remote_days" INTEGER NOT NULL,
    "work_minutes" INTEGER NOT NULL,
    "overtime_minutes" INTEGER NOT NULL,
    "late_minutes" INTEGER NOT NULL,
    "payable_units" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_monthly_summaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workspace_data_retention_settings" (
    "workspace_id" TEXT NOT NULL,
    "legal_hold" BOOLEAN NOT NULL DEFAULT false,
    "legal_hold_reason" TEXT,
    "legal_hold_set_by_id" TEXT,
    "legal_hold_set_at" TIMESTAMP(3),
    "attendance_months" INTEGER,
    "task_trash_months" INTEGER,
    "activity_months" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workspace_data_retention_settings_pkey" PRIMARY KEY ("workspace_id")
);

-- CreateIndex
CREATE INDEX "data_retention_runs_status_delete_after_idx" ON "data_retention_runs"("status", "delete_after");

-- CreateIndex
CREATE UNIQUE INDEX "data_retention_runs_workspace_id_cycle_key_key" ON "data_retention_runs"("workspace_id", "cycle_key");

-- CreateIndex
CREATE INDEX "data_export_packages_workspace_id_created_at_idx" ON "data_export_packages"("workspace_id", "created_at");

-- CreateIndex
CREATE INDEX "data_export_packages_status_expires_at_idx" ON "data_export_packages"("status", "expires_at");

-- CreateIndex
CREATE INDEX "attendance_monthly_summaries_workspace_id_month_idx" ON "attendance_monthly_summaries"("workspace_id", "month");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_monthly_summaries_workspace_id_employee_id_month_key" ON "attendance_monthly_summaries"("workspace_id", "employee_id", "month");

