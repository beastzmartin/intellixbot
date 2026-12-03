# Intellix AI Engine

One backend engine that every current and future module uses for AI: text generation, rewriting, summarisation,
translation, structured extraction and speech-to-text. It runs on [OpenRouter](https://openrouter.ai) and lives in
`backend/src/modules/ai/`.

Status: backend, migration, APIs and tests complete (2026-12-03). No web screens yet. Not yet run against the real
OpenRouter service (see AI-001 in `.ai/KNOWN_ISSUES.md`).

---

## 1. What a request goes through

```
caller (controller or another module)
  → access      platform switch · plan allow-list · workspace switch · `ai.use` permission
  → key         workspace's own OpenRouter key (if allowed and saved) else the platform key
  → models      requested → workspace feature model → workspace default → platform feature model
                → platform default → platform fallbacks; each must be allowed and available in the live catalog
  → switches    feature or group switched off on the platform or in the workspace (`disabledFeatures`)
  → limits      per-member and per-workspace requests per minute
  → cache       workspace-scoped result cache for deterministic requests
  → budget      PENDING ledger row with the estimated cost, inserted under a per-workspace advisory lock
                after checking: member daily cap, workspace monthly budget, platform monthly budget
  → OpenRouter  timeout per call; retries with backoff (honours Retry-After) on 408/429/5xx/network;
                next model on model-level failures; stop at once on 401 (bad key) and 402 (no credits)
  → validation  structured output checked against the JSON Schema (strict-mode nulls and simply omitted optional
                fields are both accepted); one repair round, then next model
  → ledger      tokens, reasoning/cached tokens, audio seconds, actual cost, latency, attempts, fallback, status
```

Every refusal (disabled, not configured, rate limited, over budget, invalid input) is also written to the ledger as
`REJECTED`, so usage reports show why requests did not run. Prompt and answer text are **never** stored; only a
SHA-256 of the input, its length and detected language.

## 2. Models and prices

Nothing about models or prices is hard-coded except the *preferred defaults*:

| Purpose | Default | Fallbacks |
| :--- | :--- | :--- |
| Text | `openai/gpt-oss-20b` | `google/gemini-2.5-flash-lite`, `openai/gpt-4.1-nano` |
| Speech-to-text | `openai/whisper-large-v3-turbo` | `openai/whisper-large-v3` |

The catalog is fetched from OpenRouter (`GET /models` for text, `GET /audio/transcriptions/models` for
speech-to-text) into `ai_models`, refreshed every `catalogRefreshHours` (default 6) and on demand. Models that
disappear are kept but marked unavailable and are skipped. Prices are kept exactly as published (USD per token, or
per audio second for Whisper). A model is only used if it is available, of the right kind (text output vs.
transcription) and not past its expiration date.

Super Admins choose defaults, fallbacks, allow-lists and per-feature models (only models being added are checked
against the catalogue, so a default OpenRouter later retired never blocks other setting changes); workspace admins can pick per-feature
and default models from the allowed, available set; a request can name a model (`model` field), which is refused
with `AI_INVALID_INPUT` if it is not allowed or not available — it is never silently swapped.

**Provider routing** (platform settings → `provider`): `order`, `ignore`, `allowFallbacks`, `dataCollection`
(`allow`/`deny`, a workspace can tighten it to `deny`) and `sort` (`price`/`throughput`/`latency`). Structured
requests also send `require_parameters: true` so OpenRouter only routes to providers that honour the schema.

## 3. Cost tracking

- Actual cost comes from `usage.cost` on each OpenRouter response (USD) and is stored in **nano-USD**
  (`cost_nanos`): a 2-second Whisper call costs about $0.0000067, which micro-USD would round by 5 %.
- When a response carries no cost, the engine estimates it from catalog prices (`cost_source = ESTIMATED`) and the
  background job later replaces it with OpenRouter's recorded cost from `GET /generation?id=…`
  (`cost_source = GENERATION`).
- Failed attempts that still produced billable output (an invalid structured answer) are added to the request's
  cost, so the ledger matches the OpenRouter bill.
- Budgets: workspace monthly budget (workspace setting, else the platform default, default $5), platform monthly
  budget for the platform key, optional per-member daily request cap. The reservation includes the estimate of the
  most expensive model in the chain, so a fallback cannot overspend. Reservations of requests that never finish
  are released after 15 minutes.

### Feature switches and daily limits

`disabledFeatures` (platform and workspace settings) switches off a feature (`reports.ai_analysis`) or a whole group
(`ideas`); `featureDailyLimits` caps requests per member per UTC day for a feature or group, and the lowest limit among
the platform and workspace rules that cover a feature applies (checked under the workspace budget lock; cache hits do not
count). `AiEngineService.availability(actor, features)` tells screens, without calling a model, whether each feature
would run and why not; `assertAvailable()` refuses early (`AI_DISABLED`, `AI_FORBIDDEN`, `AI_NOT_IN_PLAN`,
`AI_NOT_CONFIGURED`). `GET /workspaces/:id/ai` returns `featureGroups` (AI Task Creator, AI Ideas, AI Reports and their
features) with where each is switched off and its daily limit. Features ending in `_voice` are speech-to-text.

The [AI Management & Control Center](AI_CONTROL_CENTER.md) adds, through optional engine hooks, allow/deny rules by plan,
module, workspace, role or person and limits on requests, spend, tokens and audio minutes. These JSON switches and
those rules are both enforced and the stricter one wins (AICC-006); `availability()` reports refusals from both.

## 4. Languages

`core/language.ts` detects English, Hindi (Devanagari), Hinglish (Hindi in Latin script), mixed-script text and
other Indic and world scripts. The prompt tells the model what it is reading and to answer in the same language
(Hinglish answers stay in Latin script) unless an `outputLanguage` is given. Translation accepts language names or
codes, including `hinglish`. For speech-to-text, `language` takes an ISO-639-1 code; `hinglish`/`auto` leave
detection to Whisper and add a vocabulary hint prompt.

## 5. Prompt templates

Templates live in `prompts/prompt-templates.ts` (version 1 each): `text.generate`, `text.rewrite`,
`text.summarize`, `text.translate`, `text.extract`, `audio.transcribe`. Each declares its required and optional
`{{variables}}`; user input is fenced in `<input>` tags and cannot close the fence. Super Admins publish later
versions (`POST /platform/ai/prompts/:key/versions`), activate one, or roll back to the built-in version; a version
that uses an undeclared variable or drops a required one is refused. Every request records the template key and
version it used. Other modules register their own templates with `AiPromptsService.register()`.

## 6. Security

- Keys: platform key and each workspace's key sealed with AES-256-GCM (`SecretBoxService`); the workspace key's
  associated data is bound to its workspace id, so a sealed value copied to another workspace does not decrypt.
  Keys are verified against OpenRouter before saving, never returned (masked hint only) and never logged.
  `OPENROUTER_API_KEY` is a fallback for the platform key.
- Permissions (workspace RBAC): `ai.use` (run AI; Owner, Admin, Manager, Department Head, Project Manager, HR
  Manager, Member), `ai.read` (workspace usage and request log; Owner, Admin, Manager), `ai.manage` (settings,
  budget, own key; Owner, Admin). Members without `ai.read` see only their own usage and requests. Viewers and
  guests have no AI access. Platform permissions `ai.read` / `ai.manage` (Super Admin, Technical Admin; Auditor
  reads). Saving a workspace key needs a recent sign-in; saving the platform key is a sensitive admin action.
- Isolation: every query is scoped to the workspace in the URL after a permission check; cache keys include the
  workspace id; OpenRouter receives a pseudonymous `user` hash, never a user id.
- Audit: workspace setting and key changes go to the workspace audit log; platform changes to the hash-chained
  platform audit log with a reason.

## 7. HTTP API

All under `/api/v1`. Errors use the platform's RFC 7807 format with stable codes (`AI_*`).

**Workspace** — `/workspaces/:workspaceId/ai`

| Method & path | Permission | Purpose |
| :--- | :--- | :--- |
| `GET /` | member | Availability, your rights, settings, defaults, budget, limits |
| `POST /generate` | `ai.use` | `{ instruction, context?, tone?, format?, outputLanguage?, maxOutputTokens?, model? }` → `{ text, meta }` |
| `POST /rewrite` | `ai.use` | `{ text, mode: improve·expand·shorten·fix_grammar·formal·friendly·simplify·bulletize, tone?, outputLanguage? }` |
| `POST /summarize` | `ai.use` | `{ text, length?: short·medium·long, focus? }` → `{ summary, keyPoints, meta }` |
| `POST /translate` | `ai.use` | `{ text, targetLanguage, glossary? }` → `{ translation, sourceLanguage, targetLanguage, meta }` |
| `POST /extract` | `ai.use` | `{ text, schema, schemaName?, instructions? }` → `{ data, meta }` (schema subset below) |
| `POST /transcribe` | `ai.use` | `{ audioBase64, language?, vocabulary?, model? }` → `{ text, language, durationSeconds, meta }` |
| `POST /transcribe/upload` | `ai.use` | multipart `file` (+ `language`, `vocabulary`), max 25 MB |
| `GET /models?kind=TEXT\|TRANSCRIPTION` | `ai.use` | Allowed, available models with current prices |
| `GET /usage?days=` | `ai.read` (else own) | Totals, by day, feature and model; budget |
| `GET /requests` | `ai.read` (else own) | Request log, filter by status, feature, model |
| `PUT /settings` | `ai.manage` | enabled, monthlyBudgetUsd, perUserDailyRequests, textModel, transcriptionModel, featureModels, cacheEnabled, requireOwnKey, dataCollection |
| `PUT /key`, `POST /key/test`, `DELETE /key` | `ai.manage` | Workspace's own OpenRouter key |

`meta` on every result: `requestId, feature, model, provider, fallbackUsed, cached, attempts, templateKey,
templateVersion, promptTokens, completionTokens, audioSeconds, costUsd, costSource, latencyMs, inputLanguage,
keySource`.

**Platform** — `/platform/ai` (platform admin, two-factor): `GET overview`, `GET|PUT settings`, `PUT|DELETE key`,
`POST key/test`, `GET models`, `POST models/refresh`, `GET requests`, `POST reconcile`, `GET prompts`,
`POST prompts/:key/versions`, `POST prompts/:key/versions/:version/activate`. Changes need a `reason`.

Audio is identified from its bytes (WAV, MP3, FLAC, M4A/MP4, OGG, WebM, AAC); the file name and MIME type are not
trusted. WAV length is read from the header and checked against `maxAudioSeconds` before any call.

Structured output schema subset: `type`, `properties`, `required`, `additionalProperties`, `items`, `enum`, `const`,
`minLength`, `maxLength`, `pattern`, `format` (date, date-time, email, uri), `minimum`, `maximum`, `minItems`,
`maxItems`, `anyOf`, `description`, `title`; at most 400 nodes and 8 levels. Optional fields are sent to the model
as nullable (strict mode) and returned without the nulls.

## 8. Using the engine from another module

`AiModule` is global. Inject the services and always pass the real acting member:

```ts
constructor(private readonly ai: AiEngineService, private readonly text: AiTextService, prompts: AiPromptsService) {
  prompts.register({ key: 'tasks.draft', version: 1, description: '…', required: ['instruction', 'today'], optional: [], system: '…', user: '…{{instruction}}…' });
}

const { data, meta } = await this.ai.structured<TaskDraft>({
  actor: { userId, workspaceId },
  feature: 'tasks.ai_create',          // own model choice, usage line and budget accounting
  operation: 'EXTRACT',
  template: 'tasks.draft',
  variables: { instruction, today },
  inputText: instruction,
  schema: TASK_DRAFT_SCHEMA,
  schemaName: 'task_draft',
});
const summary = await this.text.summarize({ userId, workspaceId }, { text }, { feature: 'ideas.summary' });
const voice = await this.ai.transcribe({ actor: { userId, workspaceId }, feature: 'tasks.voice', audio, language: 'hinglish' });
```

The engine checks `ai.use`; callers still check their own module permissions and must validate any IDs the model
returns against the database before using them.

Consumers: the [AI Task Creator](AI_TASK_CREATOR.md) (`tasks.ai_draft`, `tasks.ai_voice`, `tasks.ai_assist`) and
[AI Ideas and AI Reports](AI_IDEAS_REPORTS.md) (`ideas.*`, `reports.*`).

## 9. Configuration

Platform settings (`PUT /platform/ai/settings`, defaults in `core/ai.constants.ts`): `enabled`, default/fallback
models, allow-lists, `featureModels`, `provider`, `requestTimeoutMs` (45 s), `transcriptionTimeoutMs` (120 s),
`maxRetries` (2), `retryBaseDelayMs` (600), `maxOutputTokens` (2048, the default per request; a feature may ask
for more, up to the model's own limit, e.g. multi-task drafts), `maxInputChars` (60 000), `cacheTtlSeconds`
(1 day), `perUserPerMinute` (20), `perWorkspacePerMinute` (120), `defaultWorkspaceMonthlyBudgetUsd` (5),
`platformMonthlyBudgetUsd` (none), `maxAudioBytes` (25 MB), `maxAudioSeconds` (900), `allowWorkspaceKeys`,
`allowedPlanCodes`, `catalogRefreshHours` (6).

Environment: `OPENROUTER_API_KEY` (fallback key), `OPENROUTER_API_BASE` (tests only), `OPENROUTER_APP_TITLE`,
`AI_BACKGROUND_JOBS`, `AI_JOBS_INTERVAL_MS`.

## 10. Data model (migration `20261213000000_ai_engine`)

`ai_platform_settings` (single row), `ai_workspace_settings`, `ai_models`, `ai_prompt_versions` (one ACTIVE per
template, partial unique index), `ai_requests` (ledger, CHECK constraints on status, key source, cost source and
non-negative amounts), `ai_response_cache`. Workspace rows cascade on workspace deletion.

## 11. Tests

- `backend/test/unit/ai-engine.spec.ts` (23): schema subset, strict conversion, JSON extraction, language
  detection, templates and injection fence, error classification, audio sniffing and WAV length, cost estimates,
  settings bounds, and the OpenRouter client against a local HTTP server.
- `backend/test/e2e/ai-engine.e2e-spec.ts` (36, PostgreSQL `task_management_ai_test`): against a local OpenRouter
  stand-in — key sealing, catalog and prices, every text operation, Hindi/Hinglish, cache, structured repair and
  fallback, retries, 402 stop, model selection and allow-lists, transcription (upload and base64, format sniffing,
  length limit), rate limits, daily cap, budgets including a concurrency test, RBAC, cross-workspace isolation,
  workspace keys and AAD binding, prompt versions, cost reconciliation, abandoned reservations, platform overview.
