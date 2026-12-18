# Intellix.Bot Universal Resource Foundation — Migration, Security, Entitlements & Test Plan (Master Prompt 01)

> **Status**: Stage 01 Implementation Specification  
> **Scope**: Master Prompt 01/05

---

## 1. Module & Feature Dependency Graph, Availability States & Quota Keys

### 1.1 Module Registry (`RESOURCE_MODULE_DEFINITIONS`)
All Resource modules are **opt-in / disabled by default** for every workspace (existing and new):

1. **`records` (Universal Records Database)**
   - **Activatable in Prompt 01**: `true` (`availabilityState: 'AVAILABLE'`)
   - **Depends On**: none (core workspace)
   - **Opt-In Sub-Features**:
     - `records_types` (Configurable Record Types & Numbering) — depends on `records`, default `true`
     - `records_custom_fields` (Typed Custom Fields & Field Security) — depends on `records`, default `true`
     - `records_relationships` (Typed Record Links & Hierarchies) — depends on `records`, default `true`
     - `records_views` (Saved Directory Views & Search) — depends on `records`, default `true`
     - `records_deduplication` (Duplicate Detection & Merge) — depends on `records`, default `false` (Standard/Enterprise presets on)
     - `resource_bulk_import` (CSV/XLSX Guided Bulk Import) — depends on `records` or `inventory`, default `true`
     - `resource_bulk_export` (Sanitized CSV/XLSX Export) — depends on `records` or `inventory`, default `true`
2. **`inventory` (Inventory Master Data)**
   - **Activatable in Prompt 01**: `true` (`availabilityState: 'AVAILABLE'`)
   - **Depends On**: `records` (enforced server-side; attempting to enable `inventory` without `records` fails unless `includeDependencies: true` or `records` is active; disabling `records` warns/blocks disabling while `inventory` remains active unless cascaded explicitly with acknowledgment)
   - **Sub-Features**:
     - `inventory_catalog` (Item Master & Classifications) — default `true`
     - `inventory_categories` (Nested Categories) — default `true`
     - `inventory_variants` (Parent Products & Option Variants) — default `false` (Simple mode off, Pro/Enterprise on)
     - `inventory_uoms` (Units of Measure & Decimal Conversions) — default `false` (Simple mode off, Pro/Enterprise on)
     - `inventory_identifiers` (SKUs, Barcodes & QR Payloads) — default `true`
     - `inventory_locations` (Hierarchical Warehouses, Zones & Bins) — default `false` (Pro/Enterprise on)
     - `inventory_item_locations` (Per-Location Reorder Config & Bins) — depends on `inventory_locations`, default `false`
   - **Planned Future Sub-Features (`NOT_YET_AVAILABLE`, non-activatable in Prompt 01)**:
     - `inventory_stock_ledger` (Master Prompt 02)
     - `inventory_batches` (Master Prompt 02)
     - `inventory_serials` (Master Prompt 02)
     - `inventory_valuation` (Master Prompt 02)
3. **`assets` (Enterprise Assets & Custody)** — `availabilityState: 'NOT_YET_AVAILABLE'`, depends on `records`, `inventory` (Master Prompt 03 — rejected on enable).
4. **`procurement` (Suppliers, Purchase Orders & Receipts)** — `availabilityState: 'NOT_YET_AVAILABLE'`, depends on `inventory` (Master Prompt 03 — rejected on enable).

### 1.2 Plan Entitlement & Limit Keys (`ENTITLEMENT_CATALOG` Extensions)
Added to `backend/src/modules/saas/core/catalog.ts` & seeded gracefully (existing `LEGACY_PLAN` / paid plans receive sensible entitlements; `PERSONAL_PLAN` excludes `inventory` and multi-branch/heavy enterprise features):

| Entitlement Key | Kind | Meaning | Default Limit / Grant Policy |
|---|---|---|---|
| `records`, `inventory` | `MODULE` | Plan allows workspace to activate Records / Inventory | Grantable on BUSINESS / ENTERPRISE / PRO / STARTER / FREE (quota-bounded on Free/Starter); `PERSONAL` grants `records` (personal database) and excludes org `inventory` |
| `records_custom_fields`, `records_relationships`, `records_deduplication`, `resource_bulk_import`, `resource_bulk_export`, `inventory_variants`, `inventory_uoms`, `inventory_locations` | `FEATURE` | Granular feature-level entitlements evaluated by `EntitlementsService` | Evaluated in `effectiveAvailability`: `AVAILABLE`, `DISABLED_BY_WORKSPACE`, `DISABLED_BY_DEPENDENCY`, `BLOCKED_BY_PLAN`, `BLOCKED_BY_PERMISSION`, `NOT_YET_AVAILABLE`, `WORKSPACE_ARCHIVED` |
| `records_types_max` | `LIMIT` | Max active record types | Free `3`, Starter `10`, Pro `50`, Business `200`, Enterprise `null` (unlimited) |
| `records_max` | `LIMIT` | Max active records | Free `500`, Starter `5,000`, Pro `50,000`, Business `250,000`, Enterprise `null` |
| `records_custom_fields_max` | `LIMIT` | Max active custom fields per workspace (across record types/items) | Free `15`, Starter `50`, Pro `250`, Business `1000`, Enterprise `null` |
| `inventory_items_max` | `LIMIT` | Max active catalog items | Free `100`, Starter `1,000`, Pro `15,000`, Business `100,000`, Enterprise `null` |
| `inventory_variants_max` | `LIMIT` | Max active product variants | Free `250`, Starter `2,500`, Pro `40,000`, Business `250,000`, Enterprise `null` |
| `inventory_locations_max` | `LIMIT` | Max active locations/warehouses/bins | Free `3`, Starter `15`, Pro `100`, Business `1,000`, Enterprise `null` |
| `resource_import_rows_max` | `LIMIT` | Max rows per bulk import batch | Free `250`, Starter `2,500`, Pro `10,000`, Business `25,000`, Enterprise `50,000` |

**Downgrade Preservation Rule**: If a workspace downgrades below current counts (e.g. has 200 items and limit drops to 100), NO records/items/fields/locations are deleted or corrupted. Reads, exports, edits to non-capacity properties, and archival continue working; ONLY creating new entities beyond the active ceiling fails with `403 ENTITLEMENT_LIMIT_REACHED` (`upgradeRequired: true`).

---

## 2. Granular RBAC Permission Matrix

All keys registered in `PermissionKey` (`backend/src/modules/rbac/constants/permissions.constant.ts`) and synced to mobile (`mobile-frontend/src/access/permissionKeys.generated.ts`):

| Permission Key | Domain / Module | Default Role Allocation (Sys Templates) | Scope / Effect |
|---|---|---|---|
| `resources.settings.read`, `resources.settings.manage` | `records` / `inventory` | `OWNER`, `ADMIN`; `MANAGER` (read) | View/update module activation, presets, terminology & onboarding |
| `records.read`, `records.create`, `records.update`, `records.delete` | `records` | `OWNER`, `ADMIN`, `MANAGER` (all), `MEMBER` (read/create/update own/assigned), `VIEWER` (read) | CRUD on Universal Records scoped by `PermissionScope` (`ALL`/`DEPARTMENT`/`TEAM`/`OWN`) + record owner/dept |
| `records.types.read`, `records.types.manage` | `records` | `OWNER`, `ADMIN`, `MANAGER` (read) | Configure record types, icons & numbering prefixes |
| `records.fields.manage` | `records` | `OWNER`, `ADMIN` | Define/evolve record & item custom fields & field-role visibility |
| `records.relationships.manage` | `records` | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER` (for editable records) | Link/unlink record relationships |
| `records.merge` | `records` | `OWNER`, `ADMIN`, `MANAGER` | Preview and execute duplicate record merge |
| `records.export`, `records.import` | `records` | `OWNER`, `ADMIN`, `MANAGER` | CSV/XLSX export & bulk import execution (checked against field visibility) |
| `inventory.read`, `inventory.items.create`, `inventory.items.update`, `inventory.items.archive` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` (all), `MEMBER` (read/create), `VIEWER` (read) | Master catalog items |
| `inventory.variants.manage` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` | Variant generation & attribute matrix |
| `inventory.categories.manage` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` | Category hierarchy CRUD |
| `inventory.uoms.manage` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` | UOM definitions & Decimal conversions |
| `inventory.locations.read`, `inventory.locations.manage` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` (read+manage), `MEMBER`/`VIEWER` (read allowed locations) | Hierarchical warehouse/location tree & item-location configs |
| `inventory.import`, `inventory.export` | `inventory` | `OWNER`, `ADMIN`, `MANAGER` | Inventory master CSV/XLSX bulk import/export |

**Object-Level & Field-Level Controls**:
- `AuthorizationService` combines: `Membership Active` -> `Workspace Active` -> `Module Enabled (explicit opt-in)` -> `Entitlement Plan & Limits` -> `Seat Assignment (if modular)` -> `Role + Override DENY` -> `PermissionScope` -> **Object-level Record/Location check** (`ownerUserId`, `departmentId`, `locationId`, `ResourceLocation.allowedRoleKeys`) -> **Field-level check** (`viewRoleKeys` / `editRoleKeys`, hidden fields stripped from GET lists, details, search projections, AND CSV/XLSX exports!).

---

## 3. Security Threat Model & Mitigations

| Threat / Attack Vector | Mitigation in Prompt 01 |
|---|---|
| **Cross-Tenant IDOR** (supplying foreign `recordId`, `recordTypeId`, `itemId`, `variantId`, `categoryId`, `uomId`, `locationId`, `jobId` from Workspace B while acting in Workspace A) | Every FK reference is validated transactionally via `TenantSecurityService` with explicit `where: { id, workspaceId }`; composite uniqueness constraints; storage keys prefixed `ws/<workspaceId>/...`. Returns `404`/`403` without leaking cross-tenant existence. |
| **Bypassing Disabled Module via Direct API Call** | New `@RequireModule('records' \| 'inventory')` decorator + `ModuleGuard` executed alongside `PermissionGuard` + service-level `assertModuleActive()`. When `enabledModules` is `null` (legacy default), opt-in modules default to `DISABLED`! |
| **Privilege Escalation via Field / Relationship Tampering** | Field values stripped/rejected against `mayView`/`mayEdit`; read-only/system/hidden fields cannot be overwritten via DTO; mass-assignment blocked by NestJS `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true })`. |
| **ReDoS via Custom Field Regex** | Safe regex complexity validator (rejects nested quantifiers like `(a+)+`, backreferences, excessive length > 120 chars, and executes matching via safe bounded linear regex check without nested backtracking patterns). |
| **Bulk Import Security (ZIP Bomb, XLSX Macro/Formula Injection, Memory Exhaustion, CSRF/Mid-Job Revocation)** | Enforce upload byte limit (10 MB), row/column hard limits (max 250 cols, plan `resource_import_rows_max`), ZIP uncompressed-to-compressed ratio / entry count inspection before passing XLSX buffer to `ExcelJS`, reject `.xlsm`/active macros/unsafe MIME, neutralize `=`, `+`, `-`, `@`, `\t`, `\r`, full-width `＝` on ALL CSV/XLSX export cells via `neutraliseFormula()`, and re-check membership + module state + quota inside background worker before persisting chunks. |
| **Concurrent Race Conditions (Numbering, SKU Uniqueness, Duplicate Merge, Toggle Optimization, Import Double-Submit)** | PostgreSQL atomic sequence `INSERT ... ON CONFLICT DO UPDATE SET next_value = next_value + 1 RETURNING next_value`; DB partial/unique constraints on `(workspaceId, identifierType, normalizedValue)`, `(workspaceId, itemCode)`, `(workspaceId, key)`; `version` optimistic concurrency checks (`409`); `pg_advisory_xact_lock` on category/location reparenting & duplicate merge; DB idempotency keys on bulk import & module/onboarding mutations. |
| **JSON/Precision Corruption on Quantities/Factors** | Use `@db.Decimal(30, 10)` and `@db.Decimal(18, 4)` with `Prisma.Decimal` math (`dec()` / `roundDec()`); never use IEEE-754 floats for UOM conversion or thresholds; serialize explicitly via exact string + rounded number DTO fields. |

---

## 4. Additive PostgreSQL / Prisma Migration Plan

- **Migration Name**: `20270131000000_universal_resource_foundation` (strictly ordered after `20270130000000_groq_control_center_telemetry`).
- **Safety Guarantee**: **100% additive**. Zero `DROP`, `TRUNCATE`, or destructive alterations to any existing table/column (`tasks`, `custom_fields`, `hrms_branches`, `workspace_locations`, `clients`, `users`, `workspaces`).
- **Rollback Script**: Companion `migration.down.sql` kept alongside verification docs / rehearsal test to verify clean teardown on isolated `*_test` database only (never run against production/dev data).
- **Rehearsal Protocol**: Execute `npx prisma migrate deploy` against an isolated test DB cloned/initialized cleanly, test forward migration + seed idempotency + concurrency constraints + clean `.down.sql` verification in Stage 08.

---

## 5. Comprehensive Test Strategy (Stage 08 Acceptance Gates)

1. **Unit Tests (`backend/test/unit/`)**:
   - Module dependency DAG validation, availability state machine (`AVAILABLE`, `DISABLED_BY_WORKSPACE`, `DISABLED_BY_DEPENDENCY`, `BLOCKED_BY_PLAN`, `NOT_YET_AVAILABLE`), safe disable preserving existing records.
   - Custom field validation, safe ReDoS regex rejection, safe vs unsafe type evolution checks.
   - UOM conversion exact `Prisma.Decimal` math (chained multi-hop, inverse, cross-dimension rejection, per-item override precedence).
   - Identifier normalization, barcode/QR structural validation (rejecting secrets/unbounded payload), variant matrix size cap & signature deduplication.
   - Spreadsheet security: CSV formula injection (`=CMD`, `+1`, `-1`, `@SUM`, `\t=`, full-width `＝`), ZIP-bomb guard rejection, bounded batch slicing.
2. **Real PostgreSQL 16 HTTP E2E & Concurrency Tests (`backend/test/e2e/`)**:
   - Two isolated workspaces (`wsA`, `wsB`) with distinct plans, users (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER`, `GUEST`, `CLIENT`), departments & locations:
     - Default disabled behavior (regression proving legacy task/project/HRMS routes unaffected when Resources/Inventory are off).
     - Enabling via Onboarding Wizard & Presets (`SIMPLE` / `PROFESSIONAL` / `ENTERPRISE`), terminology dynamically updating navigation & endpoints.
     - Cross-tenant IDOR attacks rejected across every resource endpoint (`403`/`404`).
     - Field-level visibility enforced on GET, search, AND CSV/XLSX export.
     - Location-level access enforcement & category/location hierarchy cycle rejection.
     - Concurrent SKU/barcode creation (`Promise.all` -> 1 succeeds, 1 returns `409 DUPLICATE_IDENTIFIER`), concurrent record numbering (zero duplicate sequence numbers), concurrent module toggle optimistic lock (`409`), concurrent duplicate merge (`1` succeeds, `1` fails cleanly without corrupted targets).
     - Bulk CSV & XLSX end-to-end import + rollback + mid-job module disable abort test.
     - Plan downgrade read/preservation test & non-activatable future modules (`assets`, `procurement`) rejection test.
3. **Web & Mobile Contract Verification**:
   - Web unit tests (server-driven navigation hiding disabled modules, terminology adaptation, wizard state validation, CSV export URL safety) + Web production `npm run build` / `tsc`.
   - OpenAPI regeneration (`contracts/api/openapi.json`), Mobile `sync:permissions` + `check:permissions-drift`, Mobile `generate:api` + `check:api-drift`, Mobile `typecheck`, `capabilities.test.ts`, and `contract-bindings.test.ts`.
4. **Regression Suites**: Re-run existing Phoenix RBAC (`module-switch-rbac-security-postgres`, `hierarchy-baseline-postgres`), attendance decimal (`attendance-decimal-part03-postgres`), tasks (`custom-fields` / `task-security-hardening`), and billing (`modular-billing`) tests to confirm zero regressions.
