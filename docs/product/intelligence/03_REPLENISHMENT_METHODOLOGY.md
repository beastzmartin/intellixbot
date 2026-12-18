# Master Prompt 04 — Deliverables 03–04: Deterministic Planning and Replenishment Methodology

Endpoint: `GET /workspaces/:ws/inventory/stock/replenishment?locationId&itemId&onlyShortages` (`inventory.stock.read`, stock ledger feature). Code: `backend/src/modules/inventory/stock/replenishment.service.ts`. Method id `DETERMINISTIC_REORDER_POINT_V1`. **No AI, no forecast, no writes.** Works with AI switched off.

## Buckets (per item, variant and stock-holding location, base units)

| Bucket | Source | Notes |
|---|---|---|
| usable | `AVAILABLE` balance | Quarantined, damaged and pending-inspection stock never counts. |
| reserved | balance `reserved_quantity` | Includes reservations made for material requests. |
| free | usable − reserved | Reservations are subtracted **once**. |
| openDemand | approved material-request lines from this location: approved − issued − cancelled − still-reserved part | The reserved part is already in `reserved`; draft, pending and rejected requests are excluded. |
| incomingInTransit | `IN_TRANSIT` balance at this location | Only dispatched transfers. Draft transfers, requisitions and unreceived purchases are not supply (none exist yet). |
| projected | free − openDemand + incoming | |
| target | item-location reorder point, else item reorder point, else 0 | An explicit configured value; never raised automatically. |
| shortage | max(0, target − projected) | |

Employee custody locations and archived items/locations are excluded.

## Redistribution

Surplus at another location = max(0, free − openDemand − target). Only locations the caller may see are considered, largest surplus first, never more than the shortage. Protected reservations and local demand are therefore never offered for transfer.

## Purchase quantity

remaining = shortage − transfers. If the item has a default purchase unit with a direct conversion to its base unit, the quantity is rounded **up** to whole purchase units and the excess is reported (e.g. need 10 pcs, box of 12 → 1 box = 12, excess 2). Estimated value at the current weighted-average cost is shown only with `inventory.costs.read`.

## Worked example (from `replenishment-postgres.e2e-spec.ts`)

Store A: received 50, manual reservation 10, approved request for 40 (not reserved), 5 in transit from Store B, reorder point 20 → free 40, demand 40, projected 5, shortage 15. Store B: 25 usable, reorder point 20 → surplus 5. Suggestion: transfer 5 from B, buy 1 BOX (12). After the request is reserved, reserved 50 / free 0 / demand 0 → projected and shortage unchanged (no double subtraction).

## Not implemented

Predictive forecasting, historical demand preparation, stockout censoring, backtesting, lead times, MOQ (no supplier data), expiry-aware planning (no batches), project/recipe/maintenance demand (those domains do not exist), recommendation lifecycle records, and turning a suggestion into a transfer or requisition draft.
