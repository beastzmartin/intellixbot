-- Rollback for 20270203000000_template_marketplace. Drops provenance only; installed resources stay.
DROP TABLE IF EXISTS "template_component_mappings";
DROP TABLE IF EXISTS "template_installations";
