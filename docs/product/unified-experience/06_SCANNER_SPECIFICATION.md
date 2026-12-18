# Universal scanner — specification (as built 2026-12-17)

## Layers

1. **Capture** — web `/inventory/scan`: typed input, keyboard-wedge scanners (they type and press Enter), and the browser's own `BarcodeDetector` camera API where available. Formats are those the browser reports via `BarcodeDetector.getSupportedFormats()`; nothing is promised beyond that. No library added. Native capture: not built (see `03_MOBILE_DEPENDENCY_PROPOSAL.md`).
2. **Validation and normalisation** — `backend/src/modules/inventory/scan/scan-code.ts` (`parseScan`, pure):
   - Rejects empty input, input over 256 characters and control characters. Strips the GS1 separator and wedge CR/LF.
   - Links (`scheme://…`, `javascript:`, `tel:`, `WIFI:`, `upi:` …) become `EXTERNAL_URL`. They are never fetched, opened or looked up.
   - Label JSON v1 (`INV_ITEM`, `INV_VAR`, `LOC`) is accepted only with UUID ids. A workspace id that isn't a UUID is dropped.
   - Server document references (`MR-`, `TRF-`, `RSV-`, `RCV-`, `ISS-` …) are recognised; everything else is a plain code.
3. **Authorised resolution** — `scan-resolver.service.ts`, `GET /workspaces/:ws/inventory/scan/resolve?code=&context=` (needs `inventory.read` and the inventory module):
   - The lookup stays inside the active workspace.
   - A label printed for another workspace comes back `UNKNOWN`, exactly like a code that doesn't exist.
   - Every match is returned, and `AMBIGUOUS` means the person must choose.
   - Archived items are marked and offer only "Open item".
   - Location codes respect the role-based location rules.
   - Material requests follow the same visibility rule as the request screens: the requester, or anyone with issue, approve, reconcile or return rights. A defect allowing `inventory.materials.read` to see other people's requests was found and fixed during testing.
   - Stock transactions need ledger access and a movement at a location the person may see.
4. **Context actions** — the server lists allowed actions per candidate and context (`IDENTIFY`, `RECEIVE`, `ISSUE`, `COUNT`, `MATERIAL_REQUEST`, `LOCATION_SELECT`).
   - Counting context never returns quantities and offers no issue or receipt actions.
   - Availability is attached only to a single unambiguous item, only with `inventory.stock.read`, and is read live; it's never a promise.
5. **Confirmation** — a scan never posts. Actions open screens. The web receiving and issuing forms are not built yet, so those actions show disabled with an explanation.

## Duplicate handling

- **Camera:** the same code within 2.5 s counts as one detection.
- **Typed or wedge scans:** every scan counts. Intentional repeats are allowed and reach the server as separate lookups, which change nothing.
- **Serial duplicates:** serials don't exist yet.

## Labels

`/inventory/labels` prints item and location labels with the app's own QR encoder (`lib/qr/renderQrSvg.ts`) at true size: 50×25, 70×35 and 100×50 mm, with up to 50 copies.

- **What a label holds:** `{v,t,ws,id,code}` only. No names, prices, people or links.
- **Reprinting:** gives the same code, because the ids never change.
- **Codes are internal:** they're not GS1 numbers, and manufacturer barcodes stay as stored identifiers.
- **Digital check:** both label types were decoded back to the exact payload with the browser's BarcodeDetector, and the location label resolved correctly through the scanner (2026-12-17).
- **Not done:** physical printing and phone-camera scanning of a printed label. No printer was available.

## Tests

- `test/unit/scan-code.spec.ts`: 5/5.
- `test/e2e/scan-sync-postgres.e2e-spec.ts`, scanner block 4/4: barcode with live availability and blind-count hiding; ambiguity plus the old lookup refusing it; foreign labels, unknown codes, links and oversize input; archived items, location codes, and request visibility with and without approval rights.
