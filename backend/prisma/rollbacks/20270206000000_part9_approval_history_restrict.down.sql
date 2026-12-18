-- Rollback helper for 20270206000000_part9_approval_history_restrict
ALTER TABLE "approval_audit_logs" DROP CONSTRAINT IF EXISTS "approval_audit_logs_request_id_fkey";
ALTER TABLE "approval_decisions" DROP CONSTRAINT IF EXISTS "approval_decisions_request_id_fkey";

ALTER TABLE "approval_audit_logs"
  ADD CONSTRAINT "approval_audit_logs_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "approval_decisions"
  ADD CONSTRAINT "approval_decisions_request_id_fkey"
  FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
