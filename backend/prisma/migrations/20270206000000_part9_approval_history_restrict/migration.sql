-- Forward migration: align approval_audit_logs and approval_decisions with
-- the approval_audit_logs_immutable trigger (BEFORE UPDATE blocks ON DELETE SET NULL).
ALTER TABLE "approval_audit_logs" DROP CONSTRAINT IF EXISTS "approval_audit_logs_request_id_fkey";
ALTER TABLE "approval_decisions" DROP CONSTRAINT IF EXISTS "approval_decisions_request_id_fkey";

ALTER TABLE "approval_audit_logs"
  ADD CONSTRAINT "approval_audit_logs_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "approval_decisions"
  ADD CONSTRAINT "approval_decisions_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
