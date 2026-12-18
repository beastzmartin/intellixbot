# Master Prompt 04 — Deliverables 13–15, 18, 20, 21: Tests, Security, Deployment, Handoff, Tracker

## Status: checkpoint — Master Prompt 04 is **not complete**

Built and tested: **industry template marketplace** (30 templates, preview, selective idempotent installation) and **deterministic replenishment**. Nothing is committed, pushed or deployed; Prompts 01–04 ship together.

## Tests executed (2026-12-17, local PostgreSQL 16, Asia/Kolkata session time zone)

| Suite | Result |
|---|---|
| `template-marketplace-postgres` (new) | **11/11** — listing and permission, unavailable features, selective install with dependencies and no stock change (44.1/44.6), reinstall + customisation kept (44.2), three concurrent installs (44.3), idempotent replay/mismatch, quota refusal with nothing created (44.4), same-name/different-unit item never merged (44.5), customised field kept (44.7), injected failure → PARTIAL → resume without duplicates (44.8), stale preview refused, other workspace refused |
| `replenishment-postgres` (new) | **1/1** — worked example above, reservation counted once, location-restricted employee sees no hidden-location transfer or costs |
| `industry-templates` unit (new) | **4/4** — 30 valid templates, low overlap between templates, no prices/stock/tracking, hashing, malicious manifests rejected (44.10), cycle rejected |
| Regression | inventory core 19/19, task materials 10/10, Prompt 01 5/5, module-switch 5/5, unit suites 65/65 total |
| `tsc`, OpenAPI export, mobile permission drift (368 keys), API drift, mobile typecheck | pass |

Not run: 44.9 (private templates do not exist), all of sections 45.2–52 except 45.1/45.2-equivalent replenishment checks, Phoenix-wide regression (AI, WhatsApp, automation suites untouched by this work), performance.

Environment note: one run hung at app boot while another session's Jest run was using most of the Mac's memory; the rerun passed unchanged.

## Security

- Template manifests are data only; validation blocks scripts, URLs, SQL, credential words, unsupported field types and dangling references; the service refuses to start on an invalid manifest.
- Installation uses each Prompt 01 service, so the installer needs both `resources.templates.install` and each component's own create permission; features are never switched on; quotas checked as a batch under a one-running-install-per-workspace index.
- Installations and mappings are workspace-scoped; another workspace's owner is refused.
- Replenishment filters by location access and hides costs without `inventory.costs.read`.

## Deployment

Migrations in order: `20270131000000`, `20270201000000`, `20270202000000`, `20270203000000_template_marketplace` (additive; rollback file drops provenance tables only — installed resources remain). New permissions `resources.templates.view` / `.install` (admin defaults). Recovery: a stuck `RUNNING` installation (process killed mid-install) blocks new installs in that workspace — mark it `FAILED` after confirming no installer is running, then re-install; completed components are reused through mappings and deterministic codes.

## Exact continuation list (Prompt 04)

| Area | Status |
|---|---|
| Template upgrades / three-way merge, uninstall, private templates, publishing workflow, template UI | Not started |
| Routine task and automation drafts from templates | Not started (guidance only) |
| Historical demand preparation, forecasting, backtesting, forecast storage | Not started |
| Replenishment recommendation records, lifecycle, draft creation | Not started (read-only plan) |
| AI resource tools, drafts/confirmation, billing integration | Not started |
| Document extraction, anomaly detection, NL reports | Not started (document matching also needs procurement) |
| Automation triggers/conditions/actions, Quick Rules | Not started |
| WhatsApp and voice material requests | Not started |
| External resource API, outbound webhooks | Not started |
| Intelligence UI | Not started |

## Five-part tracker

| Prompt | Status |
|---|---|
| 01 Resource foundation | Implemented, uncommitted |
| 02 Inventory core engine | Partial — backend core verified; UI, batches, serials, FIFO, counts, assembly outstanding |
| 03 Connected operations | Partial — task materials + consumable custody verified; assets blocked on serials; projects, budgets, maintenance, procurement, UI not started |
| 04 Intelligence & integrations | **Partial** — template marketplace (30 templates) and deterministic replenishment verified; AI, forecasting, automation, WhatsApp, voice, external API, UI not started |
| 05 Mobile & final audit | Not started |

Prompt 05 handoff is premature: no inventory web UI exists for Prompts 02–04, so there are no routes or components to hand over yet.
