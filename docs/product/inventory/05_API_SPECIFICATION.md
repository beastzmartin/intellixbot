# Master Prompt 02 — Deliverable 05: Stock API

Base: `/workspaces/:workspaceId/inventory`. All routes need JWT, the `inventory` module, and the feature noted. OpenAPI: `contracts/api/openapi.json` (tag "Inventory Stock Ledger"). Quantities and money are **decimal strings** in requests and responses.

## Commands (all take `idempotencyKey`: 8–120 chars `[A-Za-z0-9._:-]`)

| Method & path | Permission | Feature | Notes |
|---|---|---|---|
| `POST stock/opening` | `inventory.stock.opening` | stock ledger | `{locationId, effectiveDate?, lines:[{itemId, variantId?, quantity, uomId?, unitCost, zeroCostConfirmed?}]}` once per item/location. |
| `POST stock/receipts` | `inventory.stock.receive` | stock ledger | + `reasonCode` (`MANUAL_RECEIPT`, `EXTERNAL_SUPPLY`, `MIGRATION`, `EXTERNAL_RETURN`, `OTHER`), `externalReference?`, `targetState?`. |
| `POST stock/issues` | `inventory.stock.issue` | stock ledger (+ reservations when `reservationId`) | `reasonCode` (`OPERATIONAL_USE`, `EXTERNAL_DISPATCH`, `CONSUMPTION`, `SAMPLE`, `AUTHORIZED_REMOVAL`, `OTHER`), `recipientReference?`, `reservationId?` (single line). |
| `POST stock/adjustments` | `inventory.stock.adjust` | stock ledger | `direction` `INCREASE`/`DECREASE`, `reasonCode` (count discrepancy, found stock, damage, spoilage, expired disposal, breakage, loss, theft review, wastage, disposal, admin correction, other), `stockState?`, `notes` (required). |
| `POST stock/condition-changes` | `inventory.stock.adjust`; release to `AVAILABLE` from a restricted state needs `inventory.stock.release` | stock ledger | `{locationId, fromState, toState, reason, lines}` |
| `POST stock/returns` | `inventory.stock.return` | stock ledger | `{sourceTransactionId, targetState?, reason, lines:[{sourceMovementId, quantity}]}` (issue only). |
| `POST stock/transactions/:id/reverse` | `inventory.stock.reverse` | stock ledger | `{reason}` |
| `POST reservations` | `inventory.reservations.manage` | reservations | `{locationId, itemId, variantId?, quantity, uomId?, expiresAt?, purpose?, externalReference?}` |
| `POST reservations/:id/release` | `inventory.reservations.manage` | stock ledger | `{quantity?, reason?}` (omit quantity = all outstanding) |
| `POST transfers` | `inventory.transfers.create` (source access) | transfers | `{sourceLocationId, destinationLocationId, requestedDate?, expectedArrivalDate?, notes?, lines}` |
| `POST transfers/:id/dispatch` | `inventory.transfers.dispatch` (source access) | transfers | `{lines?:[{lineId, quantity}]}` — omit = all undispatched |
| `POST transfers/:id/receive` | `inventory.transfers.receive` (destination access only) | transfers | `{lines?, targetState?}` — omit = all in transit |
| `POST transfers/:id/return-to-source` | `inventory.transfers.dispatch` | transfers | in-transit back to source |
| `POST transfers/:id/cancel` | `inventory.transfers.create` | transfers | `{expectedVersion, reason?}`; refused while stock is in transit |

Command responses: the posted transaction (`id, reference, transactionType, postingSeq, effectiveDate, postedAt, movements[…]`, cost fields only with `inventory.costs.read`) plus `idempotentReplay`. Transfer legs return `{transaction, transfer}`.

### Idempotency contract

Same key + same payload → the original result (`idempotentReplay: true`), nothing posted again; permission is re-checked first. Same key + different payload → `409 DUPLICATE_IDEMPOTENCY_KEY`. A duplicate arriving while the first is still running waits on the database and then replays. Keys are scoped per workspace and command type and never expire.

## Reads

| Path | Permission |
|---|---|
| `GET stock?itemId&locationId&search&status=ALL|IN_STOCK|LOW|OUT&page&pageSize` | `inventory.stock.read` |
| `GET stock/items/:itemId` | `inventory.stock.read` |
| `GET stock/overview?locationId` | `inventory.stock.read` (value totals need `inventory.costs.read`) |
| `GET stock/movements?itemId&locationId&transactionType&from&to&cursor&limit` | `inventory.ledger.read` |
| `GET stock/transactions/:id` | `inventory.ledger.read` |
| `GET stock/valuation` | `inventory.costs.read` |
| `GET stock/wastage?from&to` | `inventory.ledger.read` |
| `GET stock/history?asOf=YYYY-MM-DD&itemId&locationId` | `inventory.ledger.read` |
| `GET stock/reconciliation` | `inventory.reconciliation.read` |
| `GET stock/feature-impact/:featureKey` | `resources.settings.manage` |
| `GET reservations?itemId&locationId&status`, `GET reservations/:id` | `inventory.stock.read` |
| `GET transfers?status&locationId` | `inventory.stock.read` |
| `GET transfers/:id` | stock read or any transfer permission, and access to either end |

Every read is filtered to locations the caller's role may access; cost fields are removed without `inventory.costs.read`; users limited to some locations get valuation only for those locations.

## Errors

Repository envelope `{success:false, error:{code, message, stock?}}`. `stock` carries structured details (e.g. `requested`, `physical`, `reservedForOthers`, `available`, `returnable`). Codes: `INVENTORY_DISABLED`, `FEATURE_NOT_AVAILABLE`, `INSUFFICIENT_AVAILABLE_STOCK`, `RESERVATION_CONFLICT`, `RESERVATION_EXPIRED`, `RESERVATION_NOT_FOUND`, `INVALID_STOCK_LOCATION`, `LOCATION_ACCESS_DENIED`, `INVALID_UNIT_CONVERSION`, `INVALID_QUANTITY`, `INVALID_ITEM`, `TRACKING_NOT_AVAILABLE`, `INVALID_STOCK_STATE`, `TRANSFER_NOT_FOUND`, `TRANSFER_ALREADY_RECEIVED`, `INVALID_TRANSFER_STATE`, `DUPLICATE_IDEMPOTENCY_KEY`, `IDEMPOTENCY_KEY_REQUIRED`, `COMMAND_IN_PROGRESS`, `INVENTORY_CONCURRENCY_CONFLICT`, `VALUATION_POLICY_CONFLICT`, `ZERO_COST_NOT_CONFIRMED`, `OPENING_BALANCE_EXISTS`, `BACKDATING_NOT_ALLOWED`, `RETURN_EXCEEDS_SOURCE`, `TRANSACTION_NOT_FOUND`, `TRANSACTION_NOT_REVERSIBLE`, `ALREADY_REVERSED`; Prompt 01 services add `BASE_UNIT_LOCKED`, `ITEM_HAS_STOCK`, `LOCATION_HAS_STOCK`, `FEATURE_DISABLE_UNSAFE`, `FEATURE_DEPENDENCY_MISSING`. Raw database errors are never returned.

## Events (outbox, written in the posting transaction, at-least-once)

| Event (v1) | Payload (no cost data) |
|---|---|
| `inventory.transaction.posted` | reference, transactionType, postingSeq, movementCount, itemIds, locationIds, transferId, reservationId, reversalOfTransactionId |
| `inventory.reservation.created` / `.released` / `.expired` | reference, itemId, locationId, quantity / releasedQuantity, expiresAt |
| `inventory.transfer.dispatched` / `.received` / `.returned` | reference, transactionId, lines[{lineId, quantity}] |

Consumers must be idempotent on `eventId`; `correlationId` equals the transaction correlation id. No consumers are registered in this phase.
