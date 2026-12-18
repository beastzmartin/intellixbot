# Master Prompt 02 — Deliverable 01: Prompt 01 Prerequisite Verification

> Date: 2026-12-17 · Branch `fix/bugs-and-misc-improvements` @ `2401b668` + uncommitted Phoenix/Groq/Prompt 01 work.
> Prompt 01 is implemented but **uncommitted and not deployed**. Prompt 02 builds on that working tree.

## Baseline executed before any Prompt 02 change

| Check | Result |
|---|---|
| `test/e2e/resources-inventory-foundation-postgres.e2e-spec.ts` (PG 16, `task_management_resources_test`) | **5/5 pass** |
| `npx prisma migrate status` on resources test DB | up to date (90 migrations) |

## Prompt 01 documents found

Only two Prompt 01 documents exist: `docs/product/resources/01_DISCOVERY_AND_ARCHITECTURE.md` and `02_MIGRATION_SECURITY_AND_TEST_PLAN.md`. The UX report, permission matrix, API spec, security report, test report, deployment checklist, known limitations, Prompt 02 handoff and five-part tracker listed in the Prompt 02 brief were **not found**. Verification below is therefore based on source, schema and executed tests, not on documents.

## Prerequisite table

| Prerequisite | Status | Evidence |
|---|---|---|
| Optional Records/Inventory activation | **Verified** | `OPT_IN_WORKSPACE_MODULES = ['records','inventory']` (`permissions.constant.ts`); PG test "keeps existing workspaces opt-in OFF" passes. |
| Server-driven feature availability | **Verified** | `RESOURCE_MODULE_REGISTRY` + `ResourceConfigService.assertFeatureActive` (module row, plan entitlement, feature list). |
| Workspace settings | **Verified with limitations** | `updateSettings` holds `pg_advisory_xact_lock('resmod:<ws>')`, but feature `dependsOn` was displayed and not enforced → **fixed** (see below). |
| Plan entitlements | **Verified** | `ENTITLEMENT_CATALOG`; `assertFeatureActive` rejects `NOT_IN_PLAN` / `FEATURE_NOT_AVAILABLE`. |
| Authorization infrastructure | **Verified** | `AuthorizationService.assertPermission`, `lockActorAuthority` (FOR SHARE on workspace, membership, roles). |
| Item identities | **Verified** | `InventoryItem.id` UUID, `@@unique([workspaceId, itemCode])`. |
| Variants | **Verified** | `InventoryVariant @@unique([workspaceId, itemId, attributeSignature])`. |
| Canonical base unit | **Incorrect → fixed** | `baseUomId`, `trackingMode`, `currency`, `classification` could be edited freely regardless of stock history. `hasPostedTransactionsHook` was a stub returning `false`. |
| Exact unit conversions | **Verified with limitations** | `UnitConversion.factor Decimal(30,10)`. No unique constraint → duplicates possible. The posting engine resolves only **direct** conversions (item-specific first) and rejects conflicting factors with `INVALID_UNIT_CONVERSION`. Inverse conversions must divide exactly. |
| SKU / barcode | **Verified** | `ItemIdentifier @@unique([workspaceId, identifierType, normalizedValue])`. |
| Warehouse/location hierarchy | **Verified** | `ResourceLocation` with `path`, `depth`, `isStockHolding`. |
| Location access control | **Verified with limitations** | Role-key allow list (`allowedRoleKeys`); no per-user grants. Reused as-is. |
| Item-location configuration | **Verified** | `ItemLocationConfig.isEnabled` honoured by posting (`assertItemAllowedAt`). No unique key on nullable `variantId` (not used for stock identity). |
| Item lifecycle / archival | **Partially implemented → fixed** | `archiveItem` archived items holding stock; `archiveLocation` / `isStockHolding=false` could strand stock. |
| Resource audit logging | **Verified** | `AuditService.logEvent`, `OutboxService.recordEvent(tx)`. |
| Decimal serialization | **Verified with limitations** | `decimal.util.ts` converts to JS numbers at the edge (`decToNum`). Prompt 02 returns **decimal strings** for every stock quantity and value instead. decimal.js default precision (20 significant digits) is too low for `1e12 × factor`; the engine uses a 60-digit clone. |
| Database constraints for tenant-safe FKs | **Missing → fixed** | No `(workspace_id, id)` unique keys on items/variants/locations; ledger could not use composite FKs. Added. |
| Module deactivation vs writes | **Requires remediation → fixed** | Deactivation takes `resmod:<ws>` exclusively; Prompt 02 postings take it **shared** and re-read module/feature state inside the transaction. |
| Bulk import rollback | **Requires remediation → fixed** | Rollback hard-deletes created items/locations; with ledger FKs this would fail with a raw 500. Rollback now keeps rows that have stock history. |

## Narrow foundation fixes made (Prompt 01 code)

| File | Change |
|---|---|
| `inventory-catalog.service.ts` `updateItem` | Locks the item row `FOR UPDATE`; refuses changes to base unit, tracking mode, valuation currency or a non-stock classification once movements exist (`BASE_UNIT_LOCKED`). |
| `inventory-catalog.service.ts` `archiveItem` | Refuses while stock or open reservations exist (`ITEM_HAS_STOCK`). |
| `resource-locations.service.ts` | `archiveLocation` and `isStockHolding: true → false` refuse while stock or open transfers exist (`LOCATION_HAS_STOCK`). |
| `inventory-uoms.service.ts` | `hasPostedTransactionsHook` now queries the ledger. |
| `resource-config.service.ts` | Inventory feature dependencies enforced; unsafe feature disable blocked (`FEATURE_DISABLE_UNSAFE`); `previewInventoryFeatureDisable`. |
| `resource-bulk.service.ts` | Rollback skips items/locations referenced by stock. |
| `resources.constants.ts`, `catalog.ts` | `inventory_stock_ledger` made available; `inventory_reservations`, `inventory_transfers` added; batches, serials and stock counts registered as **not yet available**. Presets updated. |

## Readiness

Stage 02 (transactional foundation) proceeded after these fixes. One Prompt 01 test assertion intentionally changed: `inventory_stock_ledger` is no longer `NOT_YET_AVAILABLE`; the test now checks `inventory_batches` instead. Prompt 01 suite re-run after all Prompt 02 changes: **5/5 pass**.
