# Groq integration — Part 01 of 04: multi-provider infrastructure, credentials, routing and financial integrity

Date: 2026-12-16 · Branch `fix/bugs-and-misc-improvements` · **Uncommitted, not deployed**
Authority for Groq behaviour: https://console.groq.com/docs (overview, api-reference, openai, structured-outputs,
reasoning, rate-limits, errors, models, prompt-caching, tool-use), read 2026-12-16.

## Outcome

Groq and OpenRouter now run behind the same `AiEngineService`. Groq chat (text, reasoning, structured JSON) and
Groq model discovery are implemented; tool calling, transcription, audio translation, speech and image input are
declared as extension contracts only (`core/ai-provider.ts`) for Parts 02–04.

**Live Groq connectivity: BLOCKED.** No Groq key exists on this machine or in `.private/`. Every Groq result
below comes from a local stand-in that speaks Groq's documented protocol; none comes from api.groq.com.

## Architecture

| Piece | Where |
|---|---|
| Transport contract (`AiTransport`, `UnifiedChatRequest/Result`, capabilities, extension contracts) | `backend/src/modules/ai/core/ai-provider.ts` |
| Groq client (native `fetch`, Bearer, timeout, AbortSignal, trusted-host check, strict parsing) | `backend/src/modules/ai/groq/groq.client.ts` |
| Documented Groq capabilities (not availability, not prices) | `backend/src/modules/ai/groq/groq-models.ts` |
| OpenRouter adapter (same request body as before) | `OpenRouterTransport` in `openrouter/openrouter.client.ts` |
| Provider registry | `backend/src/modules/ai/providers/ai-provider.registry.ts` |
| Admin API | `controllers/platform-ai-providers.controller.ts`, `services/ai-providers-admin.service.ts`, `dto/ai-providers.dto.ts` |

- **Model identity**: OpenRouter ids are unchanged. Groq ids are namespaced `groq:<groq id>` (`groq:openai/gpt-oss-20b`),
  so the same upstream id on both providers never collides. `ai_models` also has `provider` + `provider_model_id`
  with a unique index on the pair.
- **Routing**: `AUTO` is a strategy, never a transport. Order: per-feature route → workspace preference (only when
  the platform allows it) → platform strategy. Groq is **off by default**. Cross-provider fallback is **off by
  default**. A transport is only used for operations it implements (Groq STT models are synced but never routed).
- **One funding source per request**: the first candidate with a credential decides PLATFORM or WORKSPACE; other
  candidates are dropped. A workspace with any own key (or `requireOwnKey`) never falls back to platform keys.
- **Unknown prices**: Groq's API publishes no prices. New Groq rows are `price_status = UNKNOWN`: never free, never
  inside a price ceiling, never picked by price-ranked profiles, and **never run on platform credentials**. An
  administrator can enter a cited price (`PUT /platform/ai/providers/models/price`); it is snapshotted with
  provider and source and kept across syncs. Workspace-key (BYOK) requests may use unknown-price models; their cost
  is recorded as `UNKNOWN`, not invented, and nothing is charged to credits.
- **Fallback authorisation** is re-checked before every fallback attempt (`fallbackRefusal`): paid-fallback policy
  (now also for text, `textPaidFallback`, default on as before), cross-provider permission, same funding source,
  unknown price on platform credits. No candidate is tried twice in one request.
- **Circuit breaker**: `ProviderCircuitBreaker` keys by provider + model; credential errors (429, invalid key, no
  credits) open a circuit for that credential scope only (`platform` or `ws:<id>`), so one workspace's key cannot
  pause a model for others. Half-open allows one probe. Still process-local, as before.
- **Ambiguous outcomes**: timeouts, cut-off bodies and cancellations are marked `ambiguous`. Their upper-bound cost
  goes into `uncertain_cost_nanos`, which counts against workspace/platform budgets and COST quotas but is never
  charged to customer credits. Tokens are never invented (`usage_uncertain = true`).
- **Attribution**: every provider invocation writes an `ai_request_attempts` row (workspace, feature, provider,
  model, key source, logical request id, attempt number, usage, cost, price snapshot, outcome); unique
  `(request_id, attempt_no)` makes it idempotent. Credits are still debited once per logical request (unique
  `request_id` in `ai_credit_entries`).
- **Credentials**: Groq platform and workspace keys are sealed with the existing `SecretBoxService` under their own
  AADs (`ai-platform-groq-key:v1`, `ai-workspace-groq-key:<ws>:v1`), with hint, status
  (NONE/UNVERIFIED/VERIFIED/FAILED), verified-at, last error, rotated-at, disabled-at and updated-by. Keys are
  verified before saving, never returned, and not in audit entries. Workspace keys are set by platform
  administrators (workspace AI settings stay platform-managed, `managedByPlatform`).
- **Trusted host**: `GROQ_API_BASE` is accepted only for `https://api.groq.com` (loopback HTTP only outside
  production/staging). Anything else disables Groq and no request (no key) is sent.

## Database: migration `20270127000000_groq_provider_foundation` (additive)

New columns with defaults that keep old rows' meaning (all old traffic = `OPENROUTER`), new table
`ai_request_attempts`, unique `(provider, provider_model_id)` after backfilling `provider_model_id = id`, and
CHECK constraints. The only constraint change to an existing column **widens** `ai_requests_cost_source_check` to
also allow `UNKNOWN`. Nothing is dropped or rewritten. Rollback notes:
`backend/prisma/rollbacks/20270127000000_groq_provider_foundation.down.sql` (manual, keeps columns).
Deploy note: run with the normal `deploy-backend.sh` (backup, then `prisma migrate deploy`). No new env is required;
`GROQ_API_KEY`/`GROQ_API_BASE` are optional (`.env.example`).

## API (14 new paths under `/api/v1/platform/ai/providers`, platform admins, `ai.read`/`ai.manage`)

`GET /` · `PUT /routing` · `GET /models` · `PUT|DELETE /models/price` · `PUT /models/capabilities` ·
`PUT|DELETE /{provider}/key` · `PUT /{provider}/key/disabled` · `POST /{provider}/key/test` ·
`POST /{provider}/models/sync` · `GET /workspaces/{id}` · `PUT /workspaces/{id}/preference` ·
`PUT|DELETE /workspaces/{id}/{provider}/key` · `PUT /workspaces/{id}/{provider}/key/disabled` ·
`POST /workspaces/{id}/{provider}/key/test`. Feature routes gained `routingStrategy` and `crossProviderFallback`.
`AiResultMeta` gained `transportProvider`. `contracts/api/openapi.json` re-exported (1,543 → 1,557 paths, none removed).

## Bug found and fixed on the way (pre-existing)

DTO classes compile with ES2022 class fields, so every unsent field arrives as `undefined`. Platform AI settings,
workspace AI settings and control-center settings merged the DTO over the stored config, so **a partial update
reset every unsent setting to its default** (budgets, models, disabled features, and a workspace's `DEVICE_ONLY`
voice back to `CLOUD`). Merges now drop `undefined` keys (`definedOnly`). The voice-settings endpoint already did this.

## Verification (all against local stand-ins and isolated `*_test` databases)

| Check | Result |
|---|---|
| `prisma validate`, `prisma generate` | pass |
| `prisma migrate diff` (migrations → schema) | no drift in any `ai_*` table (pre-existing drift elsewhere) |
| `tsc -p tsconfig.build.json --noEmit` | 0 errors |
| `nest build` | pass |
| ESLint `src/modules/ai` | 0 problems |
| New unit `groq-provider.spec.ts` | 21/21 |
| Existing AI unit suites (engine, voice routing, control center, billing, ideas/reports, task drafting, voice comments) | 103/103, unchanged |
| Full backend unit suite (`test/unit`, sequential) | 115/115 suites, 1,324/1,324 tests |
| New PG e2e `groq-provider-postgres` (fresh `task_management_groq_test`) | 14/14 |
| New PG e2e `groq-migration-postgres` (existing-data fixture, `task_management_groq_fixture_test`) | 3/3 |
| `ai-engine` e2e | 36/36 |
| `ai-control-center` e2e | 50/51 — the failing price-ceiling case is pre-existing (`AI-CC-1`) |
| `ai-task-creator` / `ai-ideas-reports` e2e | 11/11 · 14/14 |
| `whatsapp-drafting-postgres` e2e | 35/36 — the failing pending-approval case is pre-existing |
| Live Groq API | **BLOCKED** (no key) |

Mandatory cases → tests: 1 Groq chat (e2e "runs Groq chat…", unit "sends a documented request…"); 2 OpenRouter
regression (e2e first case, unit "keeps the OpenRouter request body…", existing suites); 3 discovery (unit + e2e
sync); 4 invalid/disabled credentials (e2e key + BYOK cases, unit 401/403); 5 redaction (unit + e2e DB/audit
checks); 6 malformed responses (unit); 7 parameter mapping (unit); 8 routing (e2e); 9 authorised cross-provider
fallback (e2e); 10 unauthorised paid fallback (e2e); 11 workspace isolation (e2e BYOK + breaker); 12 concurrent
settlement (e2e credits); 13 catalog sync (e2e); 14 breaker recovery (unit); 15 device-only (e2e).

## Remaining risks

- Live behaviour of real Groq models is unverified (blocked). Capability hints come from docs read 2026-12-16 and
  can change; administrators can override per model.
- Groq prices must be entered by an administrator from a cited source before Groq can run on platform credits.
- BYOK requests on unknown-price models are not budgeted in USD (cost `UNKNOWN`); request and token quotas still apply.
- The circuit breaker is process-local (as before); with several backend instances each keeps its own state.
- Unknown-price models with a workspace key still count 0 USD toward that workspace's monthly budget.

## Prerequisites for Part 02

1. A real Groq API key (owner-supplied, saved through `PUT /platform/ai/providers/groq/key`), then a live smoke
   test of chat + `/models`, reported separately.
2. Owner-approved Groq prices (from Groq's pricing page) entered per model.
3. Deploy this backend (migration `20270127000000`) before any web/mobile client uses the new endpoints.
4. Part 02 scope (transcription/translation/speech on Groq) builds on `AiTranscriptionTransport`,
   `AiTranslationTransport`, `AiSpeechTransport` and the existing `TranscriptionGate` / `DEVICE_ONLY` rules.
