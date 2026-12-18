# Intellix.Bot Universal Resource Foundation — Discovery & Architecture (Master Prompt 01)

> **Status**: Stage 01 Discovery & Architecture Blueprint  
> **Scope**: Master Prompt 01/05 — Optional Workspace Module Activation, Entitlements, RBAC, Universal Records Database, Inventory Master Data Foundation, Bulk Import/Export, Resource Settings, and Premium Web Onboarding  
> **Git Baseline**: Branch `fix/bugs-and-misc-improvements` @ commit `2401b668e0d5ab87bdb42fe768022da41224a278` (with preserved uncommitted Phoenix Phases 02–07 & Groq Part 01–04 work)

---

## 1. Verified Technical Stack

Verified directly from [`backend/package.json`](../../../backend/package.json), [`web-frontend/package.json`](../../../web-frontend/package.json), [`mobile-frontend/package.json`](../../../mobile-frontend/package.json), and [`backend/prisma/schema.prisma`](../../../backend/prisma/schema.prisma):

| Layer | Technology & Verified Version | Key Libraries & Infrastructure |
|---|---|---|
| **Backend** | NestJS `^10.3.8`, TypeScript `^5.4.5`, Node `>=20` | `@prisma/client` `^5.14.0`, PostgreSQL 16 (local embedded `@embedded-postgres` on `localhost:5432`), `ioredis` `^5.4.1`, `socket.io` `^4.8.4`, `exceljs` `^4.4.0`, `pdfkit` `^0.17.2`, `@nestjs/swagger` `^7.3.1`, `@nestjs/throttler` `^5.1.2`, `class-validator` `^0.14.1` |
| **Web Frontend** | Next.js `^16.5.1` (App Router), React `^19.3.1`, TypeScript `^5.7.2` | Tailwind CSS `^3.4.15` (Graphite CSS variables), `lucide-react` `^0.460.0`, custom primitives (`Dialog`, `PremiumPage`, `DataTable`, `WorkPageSkeleton`), Node `--experimental-strip-types --test` unit test runner (zero external UI runtime libs) |
| **Mobile App** | Expo `~52.0.0`, React Native `0.76.5`, React `18.3.1`, TypeScript `5.0.4` | `@react-navigation/*`, `zustand` `5.1.0`, `zod` `3.25.76`, `openapi-typescript` `7.13.0`, `lucide-react-native`, custom EN/HI `i18n`, `sync-permissions.js`, `check-api-drift.sh` |
| **Database & Queue** | PostgreSQL 16 + Prisma `5.14.0` | No Bull/BullMQ/`@nestjs/schedule` installed; durable background work uses PostgreSQL-leased polling (`OutboxService`, `ReportWorkerService`, `HubJobsService`) with `FOR UPDATE SKIP LOCKED` / conditional updates |
| **API Contracts** | OpenAPI 3 (`contracts/api/openapi.json`) | Generated via `backend/src/scripts/export-openapi.ts`; consumed by `mobile-frontend` via `generate:api` / `check:api-drift` |

---

## 2. Baseline Verification Evidence (Before Code Edits)

Executed prior to modifying source or schema files:

- **`backend` `npx prisma validate`**: **PASS** (`schema.prisma` valid).
- **`backend` `NODE_OPTIONS="--max-old-space-size=4096" npx tsc -p tsconfig.build.json --noEmit`**: **PASS** (`0` errors).
- **`backend` targeted unit tests** (`7` suites: `module-switch-rbac-hardening`, `multi-workspace-rbac-hr`, `navigation-workload-permission`, `onboarding-rules`, `phoenix-authz-policy`, `project-clients-portal`, `saas-attendance-governance`): **PASS** (`7/7` suites, `74/74` tests).
- **`backend` targeted PG16 E2E baseline**:
  - `module-switch-rbac-security-postgres.e2e-spec.ts`: **PASS**.
  - `custom-fields-due-time.e2e-spec.ts`: **29/30 PASS**, **1 pre-existing date-sensitive failure** at line 734 (`expect(reminders.length).toBeGreaterThan(0)` when fixture date `'2026-12-15'` fell into the past on `'2026-12-16'`). Recorded as pre-existing baseline noise unrelated to Resources/Inventory.
- **`web-frontend` `npm test`**: **PASS** (`77/77` suites, `352/352` tests). *(Known pre-existing `PHX-037` external `tsc` errors exist in `open-next.config.ts` and `.next-*` caches; `src/` and `tests/` compile cleanly.)*
- **`mobile-frontend` `npm run typecheck`**: **PASS** (`0` errors).
- **`mobile-frontend` `npm run check:permissions-drift`**: **PASS** (`320` permission keys match backend registry).
- **`mobile-frontend` `npm run check:api-drift`**: **PASS** (generated OpenAPI types match `contracts/api/openapi.json`).

---

## 3. Existing Codebase Discovery & Classification Matrix

| Capability | Classification | Existing Source & Model Evidence | Architectural Decision for Master Prompt 01 |
|---|---|---|---|
| **Workspace Modules & Switcher** | **Reusable with critical extension** | `WorkspaceModuleKey` (19 keys), `ALL_WORKSPACE_MODULES`, `MODULE_DEPENDENCY_WARNINGS` (`permissions.constant.ts:2210-2311`); `Workspace.enabledModules`, `WorkspaceSettings.enabledModules`; `AuthorizationService.resolveWorkspaceEnabledModules` & `isModuleAllowedForActor` (`authorization.service.ts:383-432`); `WorkspacesService.getModuleDisableImpact`. | **Critical finding**: Currently, when `workspace.enabledModules` is `null`, `resolveWorkspaceEnabledModules` grants ALL modules! Add `OPT_IN_WORKSPACE_MODULES = ['records', 'inventory']` so legacy/new workspaces NEVER auto-enable `records` or `inventory` unless explicitly activated in `ResourceModuleState` / `enabledModules`. Keep `@RequireModule(...)` + `ModuleGuard` alongside `PermissionGuard`. |
| **SaaS Plans, Modular Billing & Entitlements** | **Reusable with extension** | `SubscriptionPlan`, `PlanEntitlement`, `WorkspaceSubscription`, `BillingModule`, `SubscriptionItem`, `ModuleSeatAssignment`, `FeatureFlag`, `UsageCounter`; `ENTITLEMENT_CATALOG` (`catalog.ts`), `EntitlementsService` (`entitlements.service.ts`), `SaasSeedService`. | Register new `MODULE` (`records`, `inventory`), `FEATURE` (e.g., `records_custom_fields`, `records_relationships`, `records_duplicates`, `inventory_variants`, `inventory_uoms`, `inventory_multi_location`, `resource_bulk_import`, `resource_bulk_export`), and `LIMIT` keys (`records_types_max`, `records_max`, `records_custom_fields_max`, `inventory_items_max`, `inventory_variants_max`, `inventory_locations_max`, `resource_import_rows_max`). Register future non-activatable keys (`assets`, `procurement`, `stock_ledger`) with `available: false` (`NOT_AVAILABLE` / `NOT_YET_AVAILABLE`). Sync `BILLING_MODULES` (`RECORDS_CORE`, `INVENTORY_MASTER`). Preserve downgrade data read-only! |
| **RBAC, Permissions & Tenant Isolation** | **Reusable as-is + extension** | `PermissionKey` enum (320 keys), `PermissionGuard`, `AuthorizationService` (two-tier memory + Redis version cache + `permissionRevision` + `FOR SHARE`), `TenantSecurityService` (`assertActiveWorkspaceMembership`, `getTenantRecordOrThrow`, `atomicUpdateInWorkspace`), `mobile-frontend/scripts/sync-permissions.js`. | Add granular `records.*` & `inventory.*` permission keys (category/item/variant/UOM/location/import/export/merge/config) to `PermissionKey`, `WORKSPACE_ROLE_PERMISSIONS`, and sync mobile `permissionKeys.generated.ts`. Enforce workspace ownership + active membership + module availability + RBAC permission + record/location scope on every endpoint. |
| **Custom Fields Engine** | **Validation helpers reusable; DB schema domain-coupled** | `CustomField` / `TaskCustomFieldValue` (`schema.prisma:1654-1765`, hard FK to `Task`); `HrmsCustomFieldDefinition` (`7948`); pure helpers `FIELD_KINDS`, `normalizeValue`, `normalizeConfig`, `isSafeTypeChange`, `displayValue`, `custom-field-visibility.ts`. | Do NOT overload `TaskCustomFieldValue` (which requires `taskId`). Create `ResourceFieldDefinition` + `ResourceRecordFieldValue` reusing the proven canonical-text + typed shadow columns (`numberValue Decimal(30,10)`, `dateValue`, `booleanValue`, `optionKeys`, `referenceId`), ReDoS-safe pattern checks, role/field visibility (`viewRoleKeys`, `editRoleKeys`), and `custom-field-types.ts` pure validators. |
| **Saved Views & Workspace Search** | **Reusable with extension / Separate resource directory** | `SavedView` (`schema.prisma:2142`) & `ProductivityViewsService.searchWorkspace()` (currently coupled to tasks/projects/etc.). | Add `ResourceSavedView` (scoped to workspace + `recordTypeId` or `inventory`, owner private vs shared, column/filter/sort config) so task `SavedView` queries stay clean and untouched, while exposing unified resource search bounded by scope & field visibility. |
| **Branches & Locations** | **Domain separation required** | `HrmsBranch` (`schema.prisma:7815`, strictly HRMS); `WorkspaceLocation` (`schema.prisma:4954`, tasks & location-intelligence geofencing, flat rows). | Keep `HrmsBranch` and `WorkspaceLocation` untouched for HRMS/Attendance protections (Phase 05/07). Introduce hierarchical `ResourceLocation` (supporting `WAREHOUSE`, `BRANCH`, `ZONE`, `AISLE`, `RACK`, `BIN`, `SITE`, `ROOM`, optional non-cascading link `hrmsBranchId` / `workspaceLocationId` for future/optional association, `isStockHolding`, location access scope) so warehouse/location hierarchy works independently without requiring HRMS or Attendance. |
| **Clients, Departments & Projects** | **Reusable as-is / Future read links** | `Client` (`4177`), `Department` (`2178`), `Project` (`workspaces`/`projects`). | Reuse `Department` (and optional `departmentId` scopes) cleanly. Record relationships & Inventory master data support future linking contracts without mutating `Client`/`Project` schemas unnecessarily. |
| **Files & Cloud Storage** | **Reusable with extension** | `PlatformStorageService` (`LocalStorageDriver` / `CloudflareR2Driver`), `StoredFileAsset`, `FilesController` fail-closed `entityType` allowlist. | Add `RESOURCE_IMPORT_FILE` & `RESOURCE_ATTACHMENT` to `StoredEntityType` and authorize access strictly by workspace + resource permission; enforce extension & size caps. |
| **Excel/CSV Import, Export & Formula Guard** | **Reusable helpers + Dedicated Bulk Framework** | `exceljs ^4.4.0`, `parseCsvText`/`parseXlsxBuffer` (`attendance-operations.domain.ts`), `neutraliseFormula`/`CsvWriter`/`XlsxWriter` (`report-exporters.ts`), `sanitizeSpreadsheetCell` (`report-export.helper.ts`). | Build `ResourceBulkJob` + `ResourceBulkRowError` with streaming/bounded XLSX ZIP-bomb guards, explicit CSV formula neutralization (`neutraliseFormula`), preview/mapping/dry-run validation, atomic-or-partial rollback modes, and bounded sanitized exports. |
| **Background Queue & Audit & Notifications** | **Reusable as-is** | `OutboxService` (`events/services/outbox.service.ts`), `AuditService`, PostgreSQL `FOR UPDATE SKIP LOCKED` job workers. | Persist import/export jobs in `ResourceBulkJob` processed by a leased `setInterval` worker using `SKIP LOCKED` that re-validates membership, active module state, and quota before every chunk. Record `AuditLog` + `OutboxEvent` (`resource.*` & `inventory.*` events cleanly namespaced, zero fake listeners). |
| **Decimals** | **Reusable with explicit serialization** | `dec()`, `roundDec()`, `decToNum()`, `serializeDecimalProps()` (`common/utils/decimal.util.ts`), `DecimalNumberInterceptor` (`PHX028_DECIMAL_KEYS`). | Use `@db.Decimal(30, 10)` / `Prisma.Decimal` for all numeric field values & UOM conversion factors (`conversionFactor`, `numerator`, `denominator`, default cost/reorder thresholds), zero IEEE-754 floats, and explicit `decToNum` / string precision serialization. |

---

## 4. Target Domain Boundaries & Master Prompts 01–05 Dependency Map

```
+-----------------------------------------------------------------------+
| Core Platform: Auth, Workspaces, RBAC, SaaS Entitlements, Audit,      |
| Storage, Outbox, Onboarding, Notifications, Web Shell                 |
+-----------------------------------+-----------------------------------+
                                    | (Optional Opt-In Gate + Quota + RBAC)
        +---------------------------+---------------------------+
        v                                                       v
+----------------------------------+    +----------------------------------+
| Universal Resource Platform Mod  |    | Inventory Master Data Foundation |
| (`modules/resources/`)           |    | (`modules/inventory/`)           |
| - Module Registry & Feature DAG  |    | - Classifications & Catalog      |
| - Presets & Terminology Engine   |    | - Parent Products & Variants     |
| - Configurable Record Types      |    | - Nested Categories & Trees      |
| - Typed Custom Fields + Stats    |    | - UOM Dimensions & Decimal Conv. |
| - Typed Record Relationships     |    | - SKUs, Barcodes & QR Payloads   |
| - Directory, Views, Merge        |    | - Warehouse/Location Hierarchy   |
| - CSV/XLSX Import & Export       |    | - Item-Location Configurations   |
| - 8-Step Onboarding Wizard       |    |   (NO stock qty/balances yet)    |
+----------------+-----------------+    +----------------+-----------------+
                 |                                       |
                 +-------------------+-------------------+
                                     |
         Future Non-Activatable Extension Points (`NOT_YET_AVAILABLE`)
         +---------------------------+---------------------------+
         v                           v                           v
[Prompt 02: Stock Core]   [Prompt 03: Connected Ops]  [Prompt 04-05: AI & Mobile]
- StockLedgerEntry        - Task/Project Material Req  - Template Marketplace
- StockBalance            - PurchaseOrder / GRN        - Forecasting & Voice
- Reservations/Transfers  - Assets / Tool Custody      - Barcode Scanner & Offline
- Counts / Batches / Serials - Approvals Integration   - Analytics & SLA Tuning
```

### Strict Prompt 01 Non-Premature Boundaries
1. **Disabled by default**: Zero changes to UX, navigation, or API payloads of existing workspaces that do not activate `records` or `inventory`.
2. **No inventory ledger/balances**: Database tables for `StockBalance`, `StockLedger`, `StockReservation`, `PurchaseOrder`, `GoodsReceipt`, `AssetAssignment` are **explicitly excluded** in Prompt 01.
3. **Future module placeholders**: Registry exposes `assets` (`ASSETS`) and `procurement` (`PROCUREMENT`) and planned sub-features (e.g., `inventory_stock_ledger`, `inventory_batches`, `inventory_serials`, `inventory_valuation`) ONLY as `availabilityState: 'NOT_YET_AVAILABLE'` (`activatable: false`, `grantable: false`) — returning `403/409 FEATURE_NOT_YET_AVAILABLE` if requested.
4. **Pure Extension Contracts**:
   - `InventoryItem` & `InventoryVariant` have immutable structural identity (`id`, `workspaceId`, `trackingMode`, `baseUomId`) and expose clean read lookup interfaces (`getItemMasterSnapshot()`, `resolveUomConversionFactor()`, `assertLocationAcceptsItem()`) that Prompt 02 stock ledgers will call. Once Prompt 02 lands, changing `baseUomId` / `trackingMode` will check `hasPostedTransactions` (exposed now as an extension hook returning `{ hasTransactions: false }` cleanly documented for Prompt 02).

---

## 5. Master Domain Model & Entity Ownership Catalog (Section B)

| Entity | Primary Identity & Tenant FK | Lifecycle State | Mutable vs Immutable Fields | Ownership & Authz |
|---|---|---|---|---|
| **`WorkspaceResourceModuleState`** | `id` (UUID), `@@unique([workspaceId, moduleKey])` | `DISABLED`, `ACTIVE`, `DISABLED_BY_PLAN` | `moduleKey`, `workspaceId` immutable; `status`, `enabledFeaturesJson`, `terminologyOverridesJson`, `presetKey`, `version` mutable | Owned by Workspace Security/Resource Settings (`SETTINGS_SECURITY` or `RESOURCES_SETTINGS_MANAGE`) |
| **`WorkspaceResourceOnboarding`** | `id` (UUID), `@unique workspaceId` | `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`, `SKIPPED` | `workspaceId` immutable; `currentStep`, `completedSteps`, `draftPayloadJson`, `completedAt` mutable | Owned by Workspace Admin / Onboarding (`SETTINGS_UPDATE` / `RESOURCES_SETTINGS_MANAGE`) |
| **`ResourceNumberSequence`** | `id` (UUID), `@@unique([workspaceId, scopeKey])` | Active monotonic sequence | `scopeKey`, `prefix` configurable; `nextValue` incremented atomically inside `UPDATE ... RETURNING` | System internal per workspace |
| **`ResourceRecordType`** | `id` (UUID), `@@unique([workspaceId, key])` | `ACTIVE`, `ARCHIVED` | `key` immutable once created; `singularName`, `pluralName`, `icon`, `color`, `codePrefix`, `enableHierarchy`, `showInNavigation`, `version` mutable | `records.types.manage` / `records.types.read` |
| **`ResourceFieldDefinition`** | `id` (UUID), `@@unique([workspaceId, scopeKind, recordTypeId, key])` | `ACTIVE`, `ARCHIVED` | `key`, `scopeKind` immutable; `label`, `fieldType` (validated safe evolution), `isRequired`, `configJson`, `viewRoleKeys`, `editRoleKeys`, `version` mutable | `records.fields.manage` |
| **`ResourceRecord`** | `id` (UUID), `@@unique([workspaceId, recordTypeId, recordNumber])` | `DRAFT`, `ACTIVE`, `INACTIVE`, `ARCHIVED` | `recordTypeId`, `recordNumber`, `workspaceId` immutable; `title`, `summary`, `status`, `ownerUserId`, `departmentId`, `locationId`, `parentRecordId`, `tags`, `mergedIntoRecordId`, `version` mutable | `records.read/create/update/delete/merge` |
| **`ResourceRecordFieldValue`** | `id` (UUID), `@@unique([recordId, fieldDefinitionId])` | Live value | Canonical `valueText` + typed `numberValue Decimal(30,10)`, `dateValue`, `booleanValue`, `optionKeys[]`, `referenceId` | Inherits Record + Field visibility/editability (`mayView` / `mayEdit`) |
| **`ResourceRecordRelationship`** | `id` (UUID), `@@unique([workspaceId, relationshipType, sourceRecordId, targetRecordId])` | `ACTIVE` | `workspaceId` immutable; `relationshipType`, `cardinalityMode`, `isHierarchical`, `notes` | `records.relationships.manage` + read access to both endpoints |
| **`InventoryCategory`** | `id` (UUID), `@@unique([workspaceId, parentId, slug])` | `ACTIVE`, `ARCHIVED` | `parentId`, `path`, `depth` maintained transactionally with cycle prevention; `defaultTrackingMode`, `defaultUomId` | `inventory.categories.manage` |
| **`UnitOfMeasure`** | `id` (UUID), `@@unique([workspaceId, code])` | `ACTIVE`, `ARCHIVED` | `code`, `dimension` (`COUNT`, `WEIGHT`, `VOLUME`, `LENGTH`, `AREA`, `TIME`, `PACKAGING`) immutable once used; `name`, `symbol`, `decimalPrecision` | `inventory.uoms.manage` |
| **`UnitConversion`** | `id` (UUID), `@@unique([workspaceId, itemId, fromUomId, toUomId])` | `ACTIVE`, `ARCHIVED` | Exact `factor @db.Decimal(30, 10)` + optional inverse check; cross-dimension blocked unless explicit item packaging (`itemId != null`) | `inventory.uoms.manage` |
| **`InventoryItem`** | `id` (UUID), `@@unique([workspaceId, itemCode])` | `DRAFT`, `ACTIVE`, `INACTIVE`, `ARCHIVED` | `itemCode`, `hasVariants` controlled; `classification` (`STOCKABLE`, `NON_STOCKABLE`, `SERVICE`, `CONSUMABLE`, `ASSET_TYPE`), `trackingMode`, `baseUomId`, `variantAttributesJson`, `version` | `inventory.items.*` |
| **`InventoryVariant`** | `id` (UUID), `@@unique([workspaceId, itemId, attributeSignature])` | `ACTIVE`, `INACTIVE`, `ARCHIVED` | `attributeSignature` immutable; `attributesJson`, `variantCode`, `sku`, `barcode`, `qrPayload`, `overridePrice`, `version` | `inventory.variants.manage` |
| **`ItemIdentifier`** | `id` (UUID), `@@unique([workspaceId, identifierType, normalizedValue])` | `ACTIVE`, `INACTIVE` | `SKU`, `BARCODE`, `QR`, `INTERNAL_CODE`, `MANUFACTURER_PART`; workspace-wide uniqueness on active & inactive (optional reuse policy, non-ambiguous lookup) | `inventory.items.update` / `inventory.variants.manage` |
| **`ResourceLocation`** | `id` (UUID), `@@unique([workspaceId, code])` | `ACTIVE`, `INACTIVE`, `ARCHIVED` | `locationType` (`WAREHOUSE`, `BRANCH`, `ZONE`, `AISLE`, `RACK`, `BIN`, `SITE`, `ROOM`, `COUNTER`), `parentId`, `path`, `depth`, `isStockHolding`, optional `hrmsBranchId`, `workspaceLocationId`, `allowedRoleKeys`, `version` | `inventory.locations.manage` / location-scoped read |
| **`ItemLocationConfig`** | `id` (UUID), `@@unique([workspaceId, itemId, variantId, locationId])` | `ACTIVE`, `INACTIVE` | `isEnabled`, `minThreshold @db.Decimal(18, 4)`, `maxThreshold @db.Decimal(18, 4)`, `reorderPoint @db.Decimal(18, 4)`, `defaultBinLocationId` (configuration only; zero balance columns) | `inventory.locations.manage` + `inventory.items.update` |
| **`ResourceBulkJob`** | `id` (UUID), `workspaceId`, optional `idempotencyKey` | `DRAFT`, `VALIDATED`, `QUEUED`, `RUNNING`, `COMPLETED`, `COMPLETED_WITH_ERRORS`, `FAILED`, `CANCELLED`, `ROLLED_BACK` | Re-validates membership, active module state & quotas per batch; row errors in `ResourceBulkRowError` | `resources.import` / `resources.export` / `inventory.import` |
