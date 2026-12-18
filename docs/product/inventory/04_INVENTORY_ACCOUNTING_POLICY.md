# Master Prompt 02 — Deliverable 04: Inventory Accounting Policy (policy version 1)

## Quantities (all in the item's base unit)

| Term | Definition |
|---|---|
| Physical at a location | `AVAILABLE + PENDING_INSPECTION + QUARANTINED + DAMAGED` balances at that location. |
| Usable | `AVAILABLE` balance. |
| Reserved | `reserved_quantity` on the `AVAILABLE` balance = sum of outstanding open reservations. |
| Available | `usable − reserved`. Restricted states are never subtracted again. |
| In transit | `IN_TRANSIT` balance, held against the **destination** location. Not available at source or destination. |
| Workspace total | Sum of every balance (incl. in transit) = valuation pool quantity. Parent/child locations are never summed twice because only stock-holding locations hold balances. |

Quantities of different units are never added together; dashboards chart transaction counts, not mixed quantities.

## States and movements

States: `AVAILABLE`, `PENDING_INSPECTION`, `QUARANTINED`, `DAMAGED`, `IN_TRANSIT`. Condition changes move quantity between states at one location (pairs of −q/+q); total physical stock and value do not change. Making restricted stock usable again needs `inventory.stock.release`. Marking stock damaged never removes it; disposal is a separate decrease adjustment from that state.

| Operation | Movements | Valuation |
|---|---|---|
| Opening (once per item/location) | +q target | inflow at stated cost |
| Receipt | +q `AVAILABLE` or `PENDING_INSPECTION`/`QUARANTINED`/`DAMAGED` | inflow at stated cost |
| Issue | −q `AVAILABLE` | outflow at weighted average |
| Positive adjustment | +q | stated cost, else current average (refused if none) |
| Negative adjustment / wastage / disposal | −q from chosen state | outflow at weighted average |
| Transfer dispatch | −q source `AVAILABLE`, +q destination `IN_TRANSIT` | none (internal) |
| Transfer receipt | −q `IN_TRANSIT`, +q destination state | none |
| Return to source | −q `IN_TRANSIT`, +q source `AVAILABLE` | none |
| Return against issue | +q (state chosen, default `AVAILABLE`) | inflow at the issue's historical cost |
| Reversal | exact negation of every original movement | original values (inflows leave at their exact value) |

Internal movements conserve quantity and value; the reconciliation checks this.

## Availability and negative stock

Negative physical or available stock is impossible (engine check under row locks + database CHECK). No override exists in this phase. A reservation may only be consumed by an issue that names it; direct issues and negative adjustments cannot use stock reserved for others. Multi-line documents are atomic: every line posts or none does. Partial issue is not offered automatically.

## Reservations

`ACTIVE → PARTIALLY_FULFILLED → FULFILLED`; any open reservation → `RELEASED` (manual) or `EXPIRED` (time). Releases may be partial. An expired reservation stops holding stock at its expiry time even if the worker has not run (expired inside any posting that draws on that balance, and swept every 60 s). Fulfilling an expired reservation fails with `RESERVATION_EXPIRED`. Reversing an issue does not re-open its reservation.

## Valuation

- Method: **weighted average**, pool = item (+variant) × ownership across the **whole workspace**. Transfers therefore never create gains or losses. Location values shown in reports are proportional estimates at the average cost.
- Outflow value = `round6(poolValue × qty / poolQty)`; taking the last unit takes the whole remaining value, so an empty pool always has value 0 (database CHECK).
- Unit cost snapshot = `|value| / |qty|` at 10 dp, for display only; value is authoritative.
- Missing cost is never treated as zero. Zero cost requires `zeroCostConfirmed: true`.
- Currency: the item's `currency` is the pool currency and is locked once stock history exists. Values are never summed across currencies (totals are per currency). No exchange rates are fetched.
- Historical costs are never rewritten; changing an item's default cost affects nothing posted.
- Reversing an inflow whose stock has already been consumed is refused if it would leave an empty pool with value or negative value (`VALUATION_POLICY_CONFLICT`); use an adjustment instead.
- FIFO and specific identification are **not implemented** (see handoff). The method cannot be changed because only one exists.

## Ownership

Only `COMPANY` is accepted. The ownership dimension exists on every balance, movement and pool so consignment/customer stock can be added without a second ledger.

## Dates and history

- Posting timestamp (UTC, database clock) and `posting_seq` define ledger order.
- Effective date defaults to today (UTC). Only opening stock may be dated earlier; other postings may be at most one day either side of today (time-zone tolerance) and never in the future.
- Historical balances (`GET stock/history?asOf=`) sum movements **posted** up to the end of that UTC day ("known at cutoff").
- Inventory period locks are not implemented.

## Units

Every entered quantity is converted to the base unit through a direct, item-specific-first conversion. Inverse conversions must be exact. The base quantity must fit the base unit's `decimal_precision` (e.g. pieces: whole numbers). The entered quantity, unit and factor are stored on the movement. Base unit, tracking mode, valuation currency and stock classification lock once the item has movements.

## Corrections

Posted transactions are never edited. Corrections are returns (issues only, capped by `issued − prior un-reversed returns`), full reversals (once per transaction; opening, receipt, issue without returns, adjustment, condition change, return), or new adjustments. Transfers are corrected by return-to-source.
