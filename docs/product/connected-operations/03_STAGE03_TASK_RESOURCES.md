# Master Prompt 03 — Stage 03: Records on Tasks, Task Material Requirements, Service Kits

Status: implemented and tested on PostgreSQL (2026-12-19). Not committed, pushed or deployed.

Covers spec sections 7 (task ↔ record links), 8 (task material requirements), 9 (service kits) and the
section 51 task "Resources" panel. Planning only: nothing in this stage reserves, issues, consumes or
moves stock. Physical steps stay in the material-request workflow (Stage 04/05 checkpoint) and the
Prompt 02 posting engine.

## Prerequisites re-verified for this stage

| Capability | Status | Evidence |
|---|---|---|
| Universal records, scope access (`RECORDS_READ` + scope + field visibility) | Verified, reused | `ResourceRecordsService.getRecord` (`resource-records.service.ts`) |
| Canonical task read policy (project boundary, scope, subtask inheritance) | Verified, reused | `assertTaskReadable` (`tasks/services/task-read-policy.helper.ts`) |
| Task edit right | Verified, reused | `resolveTaskActionCapabilities(...).canUpdate` |
| Item / variant / unit validation, exact Decimal | Verified, reused | `StockPostingEngine.lockItems / assertVariant / normalizeQuantity` |
| Idempotent command runner (policy lock, feature + permission re-check under lock) | Verified, reused | `StockPostingEngine.runCommand` |
| Material requests (requested/approved/issued/returned per line, reservations by source) | Verified, reused | `material-requests.service.ts`, `inventory_reservations.source_type = MATERIAL_REQUEST_LINE` |
| Transactional outbox | Verified, reused | `OutboxService.recordEvent(event, tx)` |

No prerequisite defect was found that needed remediation for this stage.

## Optional activation

| Feature key | Module | Depends on | Default | Presets |
|---|---|---|---|---|
| `records_task_links` | records | records | off | PROFESSIONAL, ENTERPRISE (new activations only) |
| `inventory_task_requirements` | inventory | inventory_catalog | off | PROFESSIONAL, ENTERPRISE (new activations only) |

Both have entitlement keys of the same name in `saas/core/catalog.ts`. Turning either off hides the
data and blocks the APIs; nothing is deleted (planning documents have no outstanding physical
obligations, so no disable blocker is needed). With both off, the task drawer makes one call (the
module overview it already shares with other panels) and renders nothing.

## Permissions (`permissions.constant.ts`)

| Key | Meaning | Default roles |
|---|---|---|
| `records.task_links.manage` | Link/unlink records on tasks you can edit | ADMIN, MANAGER, MEMBER |
| `inventory.requirements.read` | View planned materials and kits | ADMIN, MANAGER, MEMBER |
| `inventory.requirements.manage` | Plan materials / apply kits on tasks you work on | ADMIN, MANAGER, MEMBER |
| `inventory.recipes.manage` | Create, version, archive service kits | ADMIN, MANAGER |

Object rules on top of the permission:

- **Link a record**: task edit right (`canUpdate`) **and** read access to the record (permission, scope).
- **Read task links**: task visible. Contact details, address fields and live record data only when the
  reader may also open the record; otherwise title, number and type from the snapshot.
- **Record timeline** (`GET records/:id/tasks`): record access **and**, per task, task visibility. Hidden
  tasks are not listed or counted.
- **Plan materials**: task visible, not archived, and either the task edit right or being its creator,
  owner or an assignee (same people who may request materials for it).
- **Costs**: estimated unit costs and totals only with `inventory.costs.read`; setting an estimated unit
  cost without it is refused.

## Database (`20270207000000_task_resources`, additive)

- `resource_records (workspace_id, id)` unique index (new) so links reference same-workspace records.
- `task_record_links` — `is_primary`, `relationship_role`, `snapshot_json`, soft `removed_at`.
  Partial uniques: one active link per task/record; one active primary per task. Record FK is
  `ON DELETE RESTRICT` (a record with task history cannot be hard-deleted; archive keeps history).
- `service_recipes` → `service_recipe_versions` → `service_recipe_lines`. Versions and lines are
  immutable (`service_recipe_version_immutable` trigger rejects UPDATE). Lines: `line_kind`
  MATERIAL/TOOL, base `quantity`, entered quantity/unit/factor, `is_optional`.
- `task_material_requirement_revisions` (one row per revision: reason, source MANUAL/RECIPE, kit
  provenance) and `task_material_requirements` (lines carry `revision`; previous lines get
  `superseded_at`). Partial unique: an item/variant appears once among current lines. CHECKs on
  quantity > 0 and cost ≥ 0. Workspace-scoped FKs to items, variants, locations, kits.

Rollback: `prisma/rollbacks/20270207000000_task_resources.down.sql` (only before any link,
requirement or kit exists; otherwise roll forward).

## Semantics

### Records on tasks (section 7)

- Snapshot at link time: title, number, type, status, primary phone/email, and up to five
  address-like custom fields the linker could see. Later record edits never rewrite it; the panel
  shows "Now called …" when the live title differs.
- Archived and merged records accept no new links (`RECORD_NOT_LINKABLE`); existing links stay.
- Making a record primary demotes the previous primary in the same transaction (advisory lock per task).
- Unlink is soft; `?includeRemoved=true` shows removed links.
- Auto-fill of task fields from a record is **not** done (spec: never overwrite without confirmation);
  the link response carries the data a UI may offer to copy.

### Task material requirements (section 8)

- Revisions with optimistic concurrency (`expectedRevision`; 0 before the first). A revision replaces
  all current lines.
- **Fulfilled floor**: a revision may not remove or reduce an item below what has already been issued
  for the task, net of returns and rejected handovers (`REQUIREMENT_BELOW_FULFILLED`).
- Progress per item comes from the task's material requests and reservations:
  planned · requested · pending approval · approved · reserved · issued · consumed · wasted · returned ·
  outstanding to request (`planned − requested`, ≥ 0) · outstanding to issue (`planned − (issued − returned)`, ≥ 0).
  These are different measures and are never summed.
- Availability (only with stock-ledger feature and `inventory.stock.read`): free AVAILABLE stock
  (on hand − reserved) at the preferred location, or across locations the reader may access;
  custody locations excluded. Shortage = outstanding to issue − reserved − free stock (≥ 0).
- Readiness (required MATERIAL lines only): NOT_REQUIRED, MATERIALS_ISSUED, RESERVED,
  AWAITING_APPROVAL, SHORTAGE, NOT_REQUESTED, AWAITING_STOCK_OR_ISSUE. Never "ready" while a
  required line is short.
- Substitutes are recorded as planning notes only; nothing is substituted automatically.
- "Request what is left" drafts a material request for outstanding required material lines through the
  existing workflow (submit → approval engine → reservation → issue).

### Service kits (section 9)

- Every change publishes a new immutable version (`expectedVersion` guards concurrent edits).
- Applying a kit copies the chosen version into a new requirement revision (source RECIPE, kit id and
  version on the revision and on new lines). Items already planned get the kit quantity added (base
  units); optional lines only when asked; a multiplier is supported. Kit items are re-validated at
  apply time (archived/tracked items are refused).
- TOOL lines are planning only; tools are lent through custody/lending (not built yet — assets are
  blocked on serial tracking).
- Archived kits cannot be applied (`RECIPE_NOT_ACTIVE`).

## Events (outbox, same transaction)

`task.record_linked`, `task.material_requirements.revised` (revision, lineCount, source, kit),
`inventory.service_kit.published`. Payloads carry ids only (no costs, no contact data).

## API

| Method | Path (`/api/v1/workspaces/:ws/…`) | Permission |
|---|---|---|
| GET | `tasks/:taskId/records[?includeRemoved=true]` | task visible |
| POST | `tasks/:taskId/records` `{recordId, isPrimary?, relationshipRole?}` | `records.task_links.manage` + task edit + record read |
| DELETE | `tasks/:taskId/records/:linkId` | same |
| GET | `records/:recordId/tasks[?limit]` | record read; tasks filtered by visibility |
| GET | `inventory/tasks/:taskId/requirements` | `inventory.requirements.read` + task visible |
| GET | `inventory/tasks/:taskId/requirements/revisions/:n` | same |
| POST | `inventory/tasks/:taskId/requirements/revise` `{idempotencyKey, expectedRevision, reason?, lines[]}` | `inventory.requirements.manage` + plannable |
| POST | `inventory/tasks/:taskId/requirements/apply-kit` `{idempotencyKey, recipeId, expectedRevision, version?, includeOptional?, multiplier?}` | same |
| POST | `inventory/tasks/:taskId/requirements/request` `{idempotencyKey, sourceLocationId, lineIds?, includeOptional?, reason?}` | `inventory.materials.request` (+ materials feature) |
| GET | `inventory/service-kits[?status=ACTIVE\|ARCHIVED\|ALL&q=]`, `inventory/service-kits/:id[?version]` | `inventory.requirements.read` or `inventory.recipes.manage` |
| POST | `inventory/service-kits`, `…/:id/versions` `{expectedVersion,…}`, `…/:id/status` | `inventory.recipes.manage` |

Line input: `{itemId, variantId?, quantity (decimal string), uomId?, lineKind?, isOptional?, notes?,
preferredLocationId?, requiredDate?, estimatedUnitCost?, substituteItemId?}`.

Errors (RFC 7807 shape via the global filter): `RECORD_ALREADY_LINKED`, `RECORD_NOT_LINKABLE`,
`TASK_NOT_FOUND` (also for invisible tasks), `TASK_EDIT_DENIED`, `TASK_ARCHIVED`,
`INVENTORY_CONCURRENCY_CONFLICT`, `REQUIREMENT_BELOW_FULFILLED`, `RECIPE_NOT_ACTIVE`, `INVALID_ITEM`,
`INVALID_QUANTITY`, `INVALID_STOCK_LOCATION`, `TRACKING_NOT_AVAILABLE`, `DUPLICATE_IDEMPOTENCY_KEY`,
`COMMAND_IN_PROGRESS`.

## Web

- Task drawer → **Resources** panel (`components/tasks/TaskResourcesPanel.tsx`): linked records (link,
  make primary, unlink), planned materials table with readiness, "Use a kit", edit plan, "Request
  what is left". Inputs are kept on errors; a fresh idempotency key is used for the retry.
- Record page → **Work on this record** card (`components/records/RecordTasksCard.tsx`).
- Inventory → **Service kits** (`/inventory/kits`): list, detail with version picker, create, publish
  new version, archive/restore. Route guard and nav tab are feature- and permission-gated.

## Tests (real PostgreSQL 16, `task_management_resources_test`)

`test/e2e/task-resources-postgres.e2e-spec.ts` — 11/11 passed (2026-12-19), run with
`NODE_OPTIONS=--max-old-space-size=4096 npx jest --config <jest-e2e with ts-jest diagnostics off> --runInBand`:

1. Features on via ENTERPRISE preset; a workspace without them refuses (403) and ordinary tasks are untouched.
2. Primary + related links; duplicate refused; 3 concurrent duplicate links → exactly 1; primary switch keeps one primary; snapshot survives record rename/phone change.
3. Archived record keeps its links, refuses new ones; unknown record refused; hard DELETE of a linked record fails (FK RESTRICT).
4. Reader without record access sees title only (no phone, no live record) and cannot link; record timeline lists only tasks the reader may open (private-project task hidden); private task links → 404.
5. Soft unlink keeps history.
6. Kit create (KIT- code), cost fields hidden without `inventory.costs.read`, employee cannot manage kits, DB trigger blocks editing a published version.
7. Applying a kit creates revision 1 with kit provenance and **no** movement/reservation rows; kit v2 does not change the task; stale kit version refused; re-apply merges by item (250 + 500 = 750); revision 1 remains readable.
8. Two concurrent revisions with the same `expectedRevision` → one 200, one 409; three parallel identical apply-kit calls with one idempotency key → exactly one new revision.
9. Availability at preferred location, owner cost estimate (4×45 + 750×0.5 = 555), employee cannot set costs; "request what is left" drafts one request (second refused); after approval-free submit and issue, progress shows planned/requested/approved/issued/reserved correctly, readiness RESERVED; planning below issued refused; raising allowed.
10. Private task → 404 for read and apply; other workspace kit not readable; unknown kit → 404 and no revision; without read permission → 403.
11. Archived kit cannot be applied; archived list shows it.

### Browser walkthrough (2026-12-19)

Local backend (built from this source) on a `*_test` database + `next dev`, signed in as a seeded owner;
data created through the real API (kit applied ×4, site linked as primary). Checked in the in-app browser:
task drawer Resources panel (1,000 ML / 4 PCS / 20 PCS planned, ₹570.00 estimate = 400 + 140 + 30,
"Not enough stock" with "3 free, short 1" on tape), "Request what is left" → draft MR-00001 with
requested quantities updated and the button gone; `/inventory/kits` detail (₹142.50 estimate, optional
line excluded); record page "Work on this record" listing the task with role and status. All API calls
returned 200. Fixed during the walkthrough: the materials table was clipped in the drawer's narrow
column (now a stacked list), the status pill overflowed (heading wraps), kit estimate lacked a currency.

Not covered yet: screen-reader pass and keyboard-only pass; performance at large volumes.
