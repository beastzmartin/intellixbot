-- Granular billing permissions (data only; no schema change).
-- Invoice and receipt downloads now need `billing.invoices.download` (or `billing.manage`).
-- Every role that can view billing today keeps that ability, including custom roles.

INSERT INTO "permissions" ("id", "key", "name", "description", "category", "created_at")
VALUES (gen_random_uuid()::text, 'billing.invoices.download', 'Download Invoices', 'Download invoices and receipts', 'BILLING', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "role_id", "permission_id", "scope", "granted", "created_at")
SELECT gen_random_uuid()::text, rp."role_id", dl."id", 'ALL', true, CURRENT_TIMESTAMP
FROM "role_permissions" rp
JOIN "permissions" v ON v."id" = rp."permission_id" AND v."key" = 'billing.view'
CROSS JOIN "permissions" dl
WHERE dl."key" = 'billing.invoices.download'
  AND rp."granted" = true
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
