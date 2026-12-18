# Phase 03 · 07 — Deployment security configuration (PHX-018)

## Modes

`NODE_ENV` ∈ `development | test | staging | production` (`env.validation.ts`, `Environment` enum). Missing, empty or
any other value (`prod`, `Production`) is refused. Local-only behaviour (`isLocalRuntime()` in `config/runtime-mode.ts`)
is on only for `development` and `test`: generated secrets in `SecretBoxService`, private-network integrations
(`net-guard.ts`), optional platform-admin MFA, the dev test OTP.

## Required by mode

| Setting | development / test | staging / production |
|---|---|---|
| `OTP_HASH_SECRET` | optional | ≥ 32 chars, not a default |
| `AUTH_ACCESS_TOKEN_SECRET` | optional | ≥ 32 chars, not a default |
| `AUTH_ENCRYPTION_KEY` | generated locally if missing | ≥ 32 chars |
| `PLATFORM_ADMIN_MFA_OPTIONAL=true` | allowed | refused |
| `DEFAULT_TEST_OTP` | allowed in development | refused |
| `CORS_ALLOWED_ORIGINS=*` | allowed | refused |
| `THROTTLE_TTL` | 1–3600 seconds | same |

## Entrypoints

| Process | Validation | Evidence |
|---|---|---|
| API (`dist/main` / `src/main.ts`) | `ConfigModule.forRoot({ validate: validateEnvironment })` before any module starts | startup runs below |
| Queues, schedulers, realtime | run inside the API process; same validation | — |
| `generate-demo-data`, `seed-billing-catalog`, `export-openapi` | build `AppModule`, so same validation | source |
| `migrate-local-storage-to-r2` | **had no validation; now `validate: validateEnvironment` (this phase)** | startup runs below |

## Real-process startup evidence (this phase)

`docs/project-phoenix/phase-03/evidence/phx018-startup-run-cases.js` starts the real entrypoints with `ts-node` from an
**`.env`-free copy** of the current backend, with synthetic secrets, and records whether any route was mapped or the
server listened. Results: `evidence/phx018-startup-results.json`.

| Case | Exit | Routes mapped | Listening | Reason printed | Result |
|---|---|---|---|---|---|
| API, NODE_ENV missing | 1 | no | no | `NODE_ENV must be set to …` | PASS |
| API, NODE_ENV=prod | 1 | no | no | same | PASS |
| API, staging without OTP_HASH_SECRET | 1 | no | no | `…require … OTP_HASH_SECRET` | PASS |
| API, production + DEFAULT_TEST_OTP | 1 | no | no | `DEFAULT_TEST_OTP must not be set…` | PASS |
| API, production + PLATFORM_ADMIN_MFA_OPTIONAL=true | 1 | no | no | `…must not be set outside local development` | PASS |
| R2 migration script, NODE_ENV missing | 1 | — | — | `NODE_ENV must be set…` | PASS |
| API, explicit `test` (control) | stopped by test | yes | yes | — | PASS |
| API, explicit `development` (control) | stopped by test | yes | yes | — | PASS |

Diagnostics name the key and the rule, never the value (secret values were also redacted by the runner).

## Finding during verification — local `.env` is read by Prisma

The first attempt, run with `NODE_ENV` unset from an empty folder, **started**. Cause: the generated Prisma client
loads `backend/.env` (path fixed relative to the schema, `node_modules/.prisma/client/index.js` `schemaEnvPath`)
the moment it is imported, and the developer `.env` contains `NODE_ENV=development`. Deployed images are not affected:
`.dockerignore` excludes `.env*` and the `Dockerfile` sets `NODE_ENV=production`. On a developer machine, any process
that imports Prisma inherits the mode in `backend/.env`. Recorded in `.ai/KNOWN_ISSUES.md`; no code change, because
changing Prisma's env loading would also change how `prisma migrate` finds `DATABASE_URL`.

## Migration instructions

No environment change is needed for the current server (`backend.env` already sets `NODE_ENV=production` and the
strong secrets; the Dockerfile sets the mode too). If the R2 migration script is run, run it inside the backend
container as documented in `docs/operations/VPS_DEPLOYMENT.md`; it now needs the same environment as the API.
