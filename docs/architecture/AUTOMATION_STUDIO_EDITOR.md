# Automation Studio — Full-screen Editor (web) and mobile editor upgrades

Status: implemented on `feat/automation-studio-redesign` (2026-12-07). Not deployed. Decisions `DEC-270`, `DEC-271`.
Known issues: `.ai/KNOWN_ISSUES.md` §73.

The editor is a presentation layer over the existing engine. It adds no endpoint, migration or schema change.
Validity, availability, price, wallet state, simulation and runs all come from the server; the client only
classifies and lays them out.

## 1. Routes

| Route | Opens |
| --- | --- |
| `/automations/new` | New automation, simple view |
| `/automations/new/advanced` | New automation, canvas view |
| `/automations/{id}` | Simple view (classic `LEGACY` rules keep the classic editor, which can move them to Studio) |
| `/automations/{id}/advanced` | Canvas view |

These four routes render in focus mode: `AppShell` (`isFocusRoute`) drops the sidebar and header while editing.
Switching view inside the editor rewrites the URL with `history.replaceState`, so no reload and no lost state.

## 2. Files

Web (`web-frontend/src`):

- `lib/automations/canvas.ts` — pure model: node variants and library groups, search ranking, availability text
  and links, chargeability labels from the server billing mode, recents/favourites, node health, clipboard
  (copy/paste with fresh ids), bulk delete/duplicate/move, grid snap and alignment guides, box select, splicing a
  step into a connection, run/simulation state mapping, publish-issue grouping, semantic comparison
  (`semanticKey`, layout ignored like the server hash), autosave gate.
- `components/automations/studio/StudioBuilder.tsx` — editor state, toolbar, autosave, keyboard, clipboard,
  publish flow, responsive panels.
- `StudioCanvas.tsx` — pan/zoom, multi and box select, group drag with snap/alignment, wires, labelled branch
  edges, inline insert on connections, context menus, minimap, run overlay.
- `StudioNode.tsx` — node component: semantic variant (icon + one restrained tone dot), states (selected, invalid,
  incomplete, unavailable, warning, running/completed/failed/waiting/skipped, metered/paid/blocked), quick actions.
- `NodeLibrary.tsx` — searchable, collapsible, resizable library; module filter; favourites; recents; locked steps
  keep the server's reason and a link where one exists (plans, integrations).
- `NodePicker.tsx` — quick picker opened from ports, connections, the canvas, the empty state or `/`.
- `Inspector.tsx` — schema-driven step forms (moved from the old `AdvancedBuilder`), chargeability line with the
  server quote, `{{` variable autocomplete limited to values certain to exist at that step, comma lists for
  pickerless list fields, retry/timeout/funds policy, connections.
- `SimpleFlow.tsx` — WHEN → IF → THEN → NEXT view of the same definition through the lossless simple model;
  graphs it cannot show are explained and left untouched.
- `ExecutionConsole.tsx` — Problems, Test run (server simulation; live run only for active on-demand automations
  with `automation.manage`, after a confirmation) and Runs (step timeline, timing, retries, attempts, output,
  billing state, ledger links, message deliveries).
- `PublishReview.tsx` — server publish check grouped by area, jump-to-step, cost range, wallet/budget warnings;
  publish is offered only when the server says valid, success only after the server accepts.
- `Panels.tsx` — cost box plus channel billing from `GET …/automations/adapter-matrix`, issue list, version history.
- Removed: `components/automations/AdvancedBuilder.tsx` (superseded).

Mobile (`mobile-frontend/src`): `features/automations/studio/mobileEditor.ts` (`moveStep`),
`studio/mobileCost.ts` (estimate schema and wording), `api/automationsApi.ts` (`estimateStudioDefinition`),
`config/api.ts` (`workspaceAutomationEstimate`), `screens/AutomationEditScreen.tsx` (reorder, cost section).

## 3. Saving

- A new automation is created by the first manual save (it needs a name and a definition the server accepts).
- After that, autosave writes the draft about 1.8 s after the last change with the loaded `expectedRevision`.
  A newer draft on the server stops autosave (`conflict`) until the person loads theirs or keeps theirs.
- Edits made while a save is in flight stay dirty and are saved by the next autosave.
- Unsaved work is also kept in local storage and offered back after a crash or closed tab.

## 4. Money

Figures come only from the estimate, simulation, run and adapter-matrix endpoints. The client labels the
server's billing mode: `NONE` free, `RUN_METER` included, `SERVICE_METERED` metered by its owning service,
`PER_USE` paid (or "paid · blocked" while `BILLING_CONTRACT_MISSING`, AUTO-BLK-001). Workspace-owned SMTP and
WhatsApp are shown as billed by the customer's provider with no Intellix.Bot charge; platform senders stay blocked
for automations (DEC-215, DEC-249). Dry runs never charge; publishing approves no spending.

## 5. Responsive behaviour

- ≥ 1024 px: library | canvas | inspector, console below.
- 640–1023 px (tablet): full canvas editing; library is a drawer, inspector a bottom sheet.
- < 640 px (phone): canvas is a fitted preview (no dragging or wiring); editing happens in simple mode and the
  inspector sheet.

## 6. Keyboard

`/` add step · Enter inspect · arrows move · `C` connect · Ctrl/⌘ C V D copy paste duplicate · Ctrl/⌘ A select all ·
Delete · Ctrl/⌘ Z / Shift Z · Ctrl/⌘ S · F fit · L arrange · G grid · + − zoom · Shift-drag box select ·
Alt-drag no snap · `?` list. Steps, ports, menus and the picker are keyboard reachable; connections themselves are not focusable, so by keyboard a step is added from a port or the picker and rewired with the inspector's "Connect to…" controls.
