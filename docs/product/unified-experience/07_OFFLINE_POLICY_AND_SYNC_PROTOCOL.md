# Offline policy and sync protocol (server side, as built 2026-12-17)

The device is never an authority. The server re-checks every queued command at the moment it arrives, using
current membership, permissions, features, stock and approval rules. Native offline capture (the local
queue, encrypted cache and evidence files) is **not built**; it waits for the dependency decision in `03_MOBILE_DEPENDENCY_PROPOSAL.md`.

## Capability registry — `GET /workspaces/:ws/inventory/sync/capabilities`

Source: `backend/src/modules/inventory/sync/sync-commands.ts`. Policy version 1, maximum batch of 25, offline access window 72 hours. That window is for the client to enforce; a device that can't reach the server can't learn about revocations.

| Operation | Category | Built |
|---|---|---|
| Stock levels, item codes, my custody | Cached read (shown with its age) | yes |
| Request materials (create, optionally submit) | Queued command `MATERIAL_REQUEST_CREATE` | yes |
| Confirm I received materials | Queued command `MATERIAL_HANDOVER_ACKNOWLEDGE` | yes |
| Record materials used or wasted | Queued command `MATERIAL_CONSUME` | yes |
| Receive or issue stock, receive transfer | Local draft only, posted online | yes (online) |
| Dispatch transfer, adjust stock, approve, issue requested materials, settings | Online only | yes |
| Stock counts, asset inspections and meters, requisitions | Listed as not built | no |

Each entry reports `allowed` for the calling person (permission + feature).

## Command gateway — `POST /workspaces/:ws/inventory/sync/commands`

Body: `{ commands: [{ clientCommandId (UUID), commandType, schemaVersion, payload, capturedAt?, dependsOn? }] }`.

- **Allowlist only.** Anything other than the three types above fails validation (400). No URLs, methods or service names are accepted.
- **Canonical execution.** Each command calls the same `MaterialRequestsService` method the online screen uses, so stock moves only through the posting engine and approvals only through the approval engine.
- **Idempotency.** The underlying key is `sync:<actorId>:<clientCommandId>`, so a resend, a lost response or a second device produces one business effect. The outcome is stored in `sync_operations` (migration `20270204000000_offline_sync_gateway`, additive). An accepted row is final.
- **Changed payload under an old id** → `REJECTED / PAYLOAD_MISMATCH`, and nothing runs.
- **Per-command outcome.** Each command gets one of these states:
  - `ACCEPTED`: includes the server request id, reference and status, for example `PENDING_APPROVAL`.
  - `CONFLICT`: the person can act on it and retry.
  - `REJECTED`: permanent.
  - `BLOCKED`: a dependency wasn't accepted.
  - `RETRY_LATER`: server busy or session expired.

  A batch is never reported as wholly successful when part of it failed.
- **Conflict codes:**
  - `STOCK_AVAILABILITY_CHANGED`: comes with only the person's own custody figures.
  - `RESERVATION_EXPIRED`, `DOCUMENT_STATE_CHANGED`, `RESOURCE_UNAVAILABLE`, `RESOURCE_NOT_FOUND`, `INVALID_UNIT_CONVERSION`.
- **Rejection codes:** `PERMISSION_REVOKED`, `MODULE_DISABLED`, `PAYLOAD_MISMATCH`, `INVALID_PAYLOAD`, `UNSUPPORTED_SCHEMA_VERSION`, `CLOCK_INVALID`, `OBSERVATION_TOO_OLD`, `UNSUPPORTED_COMMAND`.
- **Dependencies.** `dependsOn` must already be accepted, either earlier in the same batch or in an earlier sync. A payload may refer to a request created offline as `requestId: "local:<clientCommandId>"`; the server maps that to the real id.
- **Clock.** `capturedAt` is stored as an observation only and never used as a posting date. It's refused if more than 10 minutes in the future or older than 30 days.
- **Ordering.** Commands within one batch run in order. Separate batches are independent; the database locks keep them safe.

## Outcome lookup — `GET /workspaces/:ws/inventory/sync/commands/:clientCommandId`

Returns only the caller's own command. `404 SYNC_OPERATION_NOT_FOUND` means the server has no record, and resending with the same id is safe.

## Tests (`test/e2e/scan-sync-postgres.e2e-spec.ts`, sync block 7/7, real PostgreSQL)

| Spec case | Covered by |
|---|---|
| §48.3 lost response, §48.4 concurrent devices | single request after resend and 4 parallel submissions |
| §48.5 changed payload under the same id | `PAYLOAD_MISMATCH`, one request in the DB |
| §48.6 stock no longer sufficient, §48.20 mixed batch | 7 commands → 5 accepted, 2 conflicts; resend changes nothing; ledger reconciliation healthy |
| §48.19 dependency failure | dependent `BLOCKED`; `local:` reference mapped to the server id |
| §48.13 permission revoked, §48.14 module disabled, §48.21 device clock | `PERMISSION_REVOKED`, 403 outside the inventory module, `CLOCK_INVALID` / `OBSERVATION_TOO_OLD`, `UNSUPPORTED_SCHEMA_VERSION` |

Not testable yet (they need the native client): §48.1–2 offline persistence and restart, §48.15–18 session expiry, user and workspace switching, interrupted uploads, §48.22–24 cache upgrade, discard and expiry. §48.7–12 need features that don't exist yet: reservation expiry on the device, assets, purchase orders, counts, task cancellation hooks.
