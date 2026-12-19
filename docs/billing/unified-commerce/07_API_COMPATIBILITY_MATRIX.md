# 07 — API transition and compatibility matrix

Phase 01 adds **no HTTP endpoint** and changes no request or response shape, so `contracts/api/`, the web app and the
mobile app need no change. Behaviour changes only for workspaces switched to `entitlement_engine = UNIFIED`, except
the three global fixes marked ★.

| Surface | LEGACY workspace | UNIFIED workspace |
|---|---|---|
| `GET /workspaces/:id/billing`, `/billing/modular` | unchanged | unchanged shape; `planCode` = base plan code when one exists (was `MODULAR`), `planName` "Plan + modules" |
| Module checkout (`POST …/billing/modular/checkout`, manual payments, webhooks) | unchanged (still drops a base plan — legacy behaviour) | adds what was bought; never removes; base plan kept; with a base plan the module gets its own paid window |
| Module renewal invoices (`issueRenewals`) | unchanged | module-only workspaces unchanged; composed workspaces: not yet issued (Phase 02, reported by VALIDATE) |
| Plan checkout / Super Admin plan assignment (`applyPlan`) | unchanged (still removes modules) | changes the base plan only; modules kept |
| Admin complimentary modules (`POST /platform/billing/workspaces/:id/complimentary`) | unchanged | one `GRANT_MODULE` per module until the date; subscription status untouched |
| Admin seat change, customer "change at renewal" | unchanged | unchanged (same columns), mirrored with the composed terms |
| Modular trial | unchanged | unchanged; items labelled `source = TRIAL` |
| Whole-subscription status change with a base plan via modular paths | n/a | 409 `COMPOSED_SUBSCRIPTION` |
| `EntitlementsService` (41 `forWorkspace` callers, `assertFeature`, `assertCapacity`, seats) | `terms` snapshot | resolver; same `WorkspaceEntitlements` shape |
| ★ Module catalog for purchase (`publishedModules`) | PUBLISHED **and** `price_configured` | same |
| ★ Publishing a module at price 0 | refused unless the price was deliberately saved (`price_configured`) | same |
| ★ AI usage invoice amount | exact BigInt settlement (was float + ceil) | same |
| ★ Suspended workspace, owner | `billing.view/manage`, `workspace.read`, `settings.security` only (was nothing) | same |
| Wallet endpoints, holds, notifications | unchanged; new ledger columns filled only by the engine | same |
| AI credits, add-ons, requests | unchanged | unchanged |

Readers of legacy columns (`billing_mode`, `features`, `member_limit`, `terms`, `plan_code`) stay correct because the
composition mirrors the composed result into them on every change. `billing_mode` = MODULAR when any module source
is live, else PLAN.

Removal of legacy fields (`billing_mode`, single `terms` snapshot) is **not** done and must wait until every reader
above is migrated (Phase 02+).
