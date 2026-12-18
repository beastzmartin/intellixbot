# Master Prompt 04 — Deliverable 02: Industry Template Specification

Code: `backend/src/modules/resources/templates/` (`template-manifest.ts`, `industry-templates.ts`, `template-marketplace.service.ts`, `templates.controller.ts`). Migration `20270203000000_template_marketplace`.

## Manifest (schema version 1)

A template is declarative data. Fields: `key`, `version` (semver), `name`, `industry`, `category`, `description`, `modules` (`inventory`, `records`), `recommendedFeatures` (shown only, never switched on), `components`, `guidance`.

| Component type | Created through | Identity used for matching |
|---|---|---|
| `UOM` | `InventoryUomsService.createUom` | unit code (same dimension → reuse, otherwise conflict) |
| `CONVERSION` (item packaging) | `InventoryUomsService.upsertConversion` | item + from + to (same factor → reuse, otherwise conflict) |
| `CATEGORY` | `InventoryCategoriesService.createCategory` | slug under the same parent (reuse) |
| `LOCATION` | `ResourceLocationsService.createLocation` | location code (same type → reuse, otherwise conflict) |
| `ITEM` | `InventoryCatalogService.createItem` | deterministic item code `TPL-<sha256(template:component)[0..12]>` (own item → reuse); same name → **decision required** (reuse only if unit and classification match; never auto-merged) |
| `RECORD_TYPE` | `ResourceTypesService.createRecordType` | record key |
| `RECORD_FIELD` | `ResourceTypesService.createFieldDefinition` | record type + field key (same type → reuse, otherwise conflict: your field is kept) |

Each service still enforces its own permission, feature switch, quota and validation. Unit references are either a standard workspace unit (`std:PCS`, `KG`, `G`, `L`, `ML`, `M`, `CM`, `BOX`, `PACK`, `HR`) or a template unit component.

**Guidance** (`routines`, `recipes`, `notes`) is returned with `installable: false`. Service recipes, maintenance plans, routine tasks and automation drafts are not installed because those services do not exist yet.

**Never in a manifest** (validator rejects): scripts, URLs, SQL, the words password/API key/token, unknown features, unsupported field types (user, department, project, client, file, formula), invalid unit codes or factors, dangling references, duplicate keys or location codes, dependency cycles, text over 400 characters, more than 400 components. Manifests never contain prices, stock, suppliers or people. Items are installed with tracking mode `NONE` (batch/serial are guidance only).

**Integrity:** every manifest is validated and SHA-256 hashed (canonical JSON) when the service starts; an invalid manifest stops the application. Installations record template key, version and hash.

## Preview (`POST /workspaces/:ws/resources/templates/:key/preview`)

Read-only. Input: optional component keys (dependencies are added and flagged `includedAsDependency`) and decisions `{componentKey: REUSE|CREATE|SKIP}`. Each entry gets one status: `CREATE`, `REUSE`, `ALREADY_INSTALLED`, `NEEDS_DECISION`, `CONFLICT` (only `SKIP` possible), `UNAVAILABLE` (feature off — install never switches it on), `BLOCKED` (a dependency will not be installed, or a standard unit is missing), `SKIPPED`. Also returns quota impact per limit (`inventory_items_max`, `inventory_locations_max`, `records_types_max`, `records_custom_fields_max`), `canInstall`, and `planHash`.

## Installation (`POST .../:key/install`)

1. `idempotencyKey` (same key + same payload replays; different payload → `DUPLICATE_IDEMPOTENCY_KEY`).
2. Claim the workspace's single installation slot (partial unique index on `RUNNING`), otherwise `TEMPLATE_INSTALL_IN_PROGRESS`.
3. Re-plan; refuse if `planHash` differs (`TEMPLATE_PREVIEW_STALE`), if decisions are missing (`TEMPLATE_CONFLICT`), or if the batch would exceed a limit (`TEMPLATE_QUOTA_EXCEEDED`, nothing created).
4. Create components in dependency order through the services above, recording a `template_component_mappings` row (provenance: template, version, component key, resource id, CREATED/REUSED) after each.
5. Finish `COMPLETED`, or `PARTIAL` (some created, error recorded) / `FAILED`. A new installation resumes: mapped components show `ALREADY_INSTALLED`, and deterministic identities stop duplicates even if a crash happened between creating a resource and writing its mapping.

Not done in this checkpoint: upgrades and three-way comparison, uninstall, private workspace templates, platform publishing workflow (templates are published by code release), routine task and automation drafts, UI.

## The 30 starter configurations

Construction & Contractor · Restaurant & Café · Cloud Kitchen · Retail & Kirana · Salon & Spa · Clinic & Pharmacy Inventory · Hospital Department Supplies · Hotel Housekeeping · Facility Management · Commercial Cleaning · General Field Service · AC Servicing · Electrical Contractor · Plumbing Services · Automobile Workshop · Fleet & Logistics · Manufacturing Workshop · Warehouse & Distribution · School & Educational Institution · IT & Corporate Office · Agriculture & Farm Operations · Solar Installation & Maintenance · Property Management · Event Management · Security Agency · Laundry & Dry Cleaning · Printing & Signage · Bakery & Confectionery · Telecom & Network Installation · Custom Business Starter.

Each has its own categories, locations, starter items (consumables, stock goods and reusable `ASSET_TYPE` equipment distinguished), item-specific packaging where relevant, and — for service businesses — record types with typed fields (customers, vehicles, sites, properties, AC units, installations, venues, premises). Component counts shown in the API are derived from the manifests. Reorder points are editable starter assumptions; clinical, chemical, refrigerant and electrical templates state that no safety or regulatory guidance is given.
