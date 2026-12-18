-- Drops only the column added by 20270126000000. Approvals, their history and task sign-offs are not touched.
-- Run it only after the backend that writes the column has been rolled back.
ALTER TABLE "client_approvals" DROP COLUMN "completion_cycle";
