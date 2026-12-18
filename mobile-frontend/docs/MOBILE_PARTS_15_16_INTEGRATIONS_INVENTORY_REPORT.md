# Mobile Parts 15 & 16 — Integrations Hub, Inventory & Stock

Date: 2026-12-18. Mobile only. Uncommitted, not pushed, not deployed, **not built or run on any device**
(no Android SDK, Xcode or CocoaPods here). No backend change, no schema change, no migration.

## Part 15 — Integrations Hub

### Inspected
Backend `integrations-hub`: catalog (5 integrations backed by code), connections with server-computed
health, provider connection tests, enable/disable, disconnect (revokes and erases credentials), job
history, activity log, usage, SMTP (save/test email), WhatsApp Cloud (credentials, webhook, template sync,
mapping, messages, retries), MCP client (OAuth, discovery, capability policy, execution with approval),
Intellix MCP server tokens, personal Google Calendar (OAuth with one-time state + PKCE, settings, resync,
history), net-guard SSRF protection. Mobile had **nothing**; the parity row called it Web-only and wrongly
listed "webhooks" (no webhook connector exists).

### Integration availability matrix
| Integration | Backend | Mobile now |
| --- | --- | --- |
| Google Calendar (personal) | Working | Connect (browser consent), status, events synced/failed/pending, test, resync, pause, disconnect |
| WhatsApp Business (customer-owned) | Working | Health, test, pause, disconnect, jobs, activity; credentials/templates/mapping on Web |
| SMTP (customer-owned) | Working | Same as WhatsApp; credentials on Web |
| MCP servers (client) | Working | Health, test, pause, disconnect, **tool-call approvals** (approve/reject with arguments shown) |
| Intellix MCP server | Working | Listed with availability; tokens on Web |
| Sheets, Drive, Outlook, Teams, Tally, Zoho, Shopify, Razorpay, n8n/Make, custom REST | **Do not exist** | Listed as not available yet |
| Incoming / outgoing webhooks, data mapping studio, sync conflict review | **Do not exist** | Not offered |

### Added
- `features/integrations/*` and **Integrations** (More → Account): catalog grouped by category with search,
  states only from server counts/health (an unavailable or unconnected integration is never shown as
  connected); Connected list; connection sheet with status, health, last success/check/error, token
  expiry, credential hints (never secrets — unknown fields are dropped), recent jobs; Test connection;
  Pause/Resume; Disconnect with the consequence spelled out (external records are not deleted); Activity
  log with status filter and pages; **Tool approvals** for `integrations.manage` (self-approval still blocked
  by the server).
- Google Calendar connect opens only an `https://accounts.google.com/` URL returned by the server; the
  screen refreshes when the app returns to the foreground.
- Capabilities `integrations.hub`, `integrations.read`, `integrations.manage`.

### Customer-owned WhatsApp exemption
Unchanged (server billing). Disconnect text warns that fallback to the platform sender may be charged.

## Part 16 — Inventory & Stock

### Inspected
Items, categories, units and conversions, variants, identifiers/QR, locations; ledger with opening,
receipts, issues, returns, adjustments, condition changes, reversals; reservations; transfers (dispatch,
receive, return, cancel); valuation; wastage; historical stock; reconciliation; replenishment; scan
resolver; material requests and custody (already on mobile); offline sync gateway (already on mobile).
**Not in the backend:** batches/expiry, serial numbers, physical count sessions, fixed assets and employee
asset assignment, maintenance, disposal, suppliers, purchase requisitions, purchase orders.

### Already on mobile (unchanged)
Scan (camera via expo-camera, handheld scanners, typing), My materials, material requests, offline work.

### Added
- **Stock** (More → Inventory): server dashboard (items in stock, low, out, reserved, in transit,
  restricted, stock value per currency only with `inventory.costs.read`), location filter, search, status
  filter, server pagination; item sheet with totals, per-location balances, open reservations and recent
  movements. Nothing is summed on the phone.
- **Receive / Issue / Adjust stock**: item by scanned/typed code (server lookup) or name search, location,
  quantity in the base unit (validated as the server parses decimals), unit cost with explicit zero-cost
  confirmation, server reason codes, reference, notes (required for adjustments). One idempotency key per
  entry, reused on retry and replaced after any edit; posting needs a connection; errors explained in plain
  words (insufficient stock, location access, valuation policy, tracking not available…).
- **Stock movements**: append-only ledger view with type filter and cursor pages.
- Capabilities `inventory.stock`, `inventory.ledger`, `inventory.receive`, `inventory.issue`,
  `inventory.adjust`, `inventory.transfersReceive` (same module rule as before: inventory needs records).

### Web only for now
Item master editing, categories/units, locations, transfers, reservations, returns, reversals, opening
balances, valuation and wastage reports, exports.

## Tests
| Check | Result |
| --- | --- |
| New `mobile-p1516-integrations-inventory.test.tsx` | 14/14 (incl. idempotency key reused on retry, new after edit) |
| Mobile full Jest | 107 suites passed (12 live skipped), 1,529 tests passed, 0 failed |
| Mobile tsc / ESLint errors / permission drift / API drift | 0 / 0 / OK (368) / OK |
| Backend `inventory-core-engine-postgres` on local PostgreSQL (`_test` DB) | 19/19: concurrent issues never negative, duplicate submissions post once, reservations never overcommit, transfers conserve stock, multi-line atomic, ledger immutable, tenant isolation, cost visibility |
| Provider connections (Google, Meta, SMTP, MCP) | **not tested** — no sandbox credentials here |
| Android / iOS builds, camera, OAuth round trip, devices | **not run** |

Note: the backend suite ran with ts-jest type-checking off and a 4 GB heap (the default run ran out of
memory on this 8 GB machine). Backend code was not changed.

## Remaining blockers
1. Device QA (camera scan, Google consent round trip, forms on tablets).
2. Backend work needed first: batches/expiry, serials, count sessions, assets & assignment (HRMS
   onboarding/offboarding), suppliers, purchase requisitions/orders, webhooks, more connectors, mapping studio.
3. Mobile follow-ups possible on existing APIs: transfer receive, reservations, returns, item master edit.
