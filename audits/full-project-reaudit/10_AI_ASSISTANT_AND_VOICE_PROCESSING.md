# 10 — AI Assistant and Voice Processing

> **Audit Scope**: AI Assistant (`intellix`, `ai-engine`), AI task creation (`ai-task-creator`), AI credit/wallet ledger & nano-dollar billing (`ai-credits`, `ai-billing`, `platform-ai-control`), platform AI controls (`platform-ai`), voice transcription/processing flows, prompt-injection exposure, and authorization enforcement on AI-invoked mutations.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-006`, `PHX-021`, `PHX-031`, `PHX-033`.

---

## 1. Module Coverage & Architectural Assessment

Intellix.Bot's AI stack resides across `backend/src/modules/intellix/`, `ai-engine`, `ai-task-creator`, `ai-credits`, `ai-billing`, `platform-ai`, and `platform-ai-control`, with Web/Mobile voice & AI composers on the clients (`mobile-frontend/src/features/` voice capabilities, `web-frontend` AI panels).

Inspected components:
- `backend/src/modules/intellix/intellix.service.ts` (`1-100`)
- `backend/src/modules/ai-engine/ai-engine.service.ts` (`185-280,550-655,974-1075,1165-1265`)
- `backend/src/modules/ai-task-creator/ai-task-creator.service.ts` (`1-100,240-325,513-620,660-860`)
- `backend/src/modules/ai-credits/ai-credits.service.ts` (`265-360`)
- `backend/src/modules/ai-billing/ai-billing.service.ts` (`:813`)
- `backend/src/modules/platform-ai/platform-ai.controller.ts` (`1-45`) and `platform-ai-control.controller.ts` (`:399`)

Positive engineering verified:
- AI task execution delegates into domain services (`TasksService`), ensuring AI does not execute raw unguarded Prisma writes for task creation.
- Centralized AI credits ledger (`ai-credits.service.ts`) and platform AI control gates (`PlatformAdminGuard`) exist for credit tracking and model administration.

Critical & Moderate risks discovered:
1. **Inherited Domain Governance Bypass & Relation ID Risks**: Because AI task creation funnels through `TasksService`, it inherits `PHX-006` (unvalidated relation FKs on task payloads) and `PHX-021` (if AI-generated task updates alter evidence rules).
2. **Floating-Point Conversion in AI Nano-Dollar Billing (`PHX-031`, P2)**: Precision conversion via `::float8` SQL cast (`ai-billing.service.ts:813`) and `Math.round(dto.amountUsd * 1e9)` (`platform-ai-control.controller.ts:399`).
3. **Audit & Ledger Data Loss on Cascade Delete (`PHX-033`, P1)**: `AiCreditEntry` carries `onDelete: Cascade` from `Workspace` / `Employee` in `schema.prisma`, risking financial credit history loss on hard deletes.
4. **External Provider Keys & Default `NODE_ENV` Degradation (`PHX-018`, P1)**: `secret-box.service.ts:11-16` falls back to dev encryption/defaults if `NODE_ENV` defaults to `development` when unset.

---

## 2. Detailed Findings

### PHX-031 (AI Billing Scope) — Float conversions (`::float8` & `amountUsd * 1e9`) in AI billing calculations
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: AI Billing & Platform AI Control
- **Affected platform**: Backend / PostgreSQL
- **Exact file path**: `backend/src/modules/ai-billing/ai-billing.service.ts`, `backend/src/modules/platform-ai/platform-ai-control.controller.ts`
- **Exact line numbers**: `ai-billing.service.ts:813`; `platform-ai-control.controller.ts:399`
- **Relevant function or component**: `AiBillingService` usage/rate SQL expression; `PlatformAiControlController` credit/price USD-to-nanodollar conversion
- **Root cause**: Despite storing AI sub-cent values as nano-dollars (`BigInt`), intermediate conversions evaluate `::float8` in SQL and JavaScript IEEE-754 floating-point multiplication (`Math.round(dto.amountUsd * 1e9)`).
- **Current behavior**: Conversion of decimal USD figures or high-volume token rates passes through binary floating point (`float8`/`number`), allowing fractional rounding drift across high-frequency AI metering.
- **Expected behavior**: Parse USD string/Decimal inputs via exact fixed-point string parsing or `Prisma.Decimal` (scaling by `10^9` in `Decimal` / `NUMERIC` before converting to `BigInt`), and cast via PostgreSQL `NUMERIC`, never `float8`.
- **Affected roles**: Platform Admins, Billing Finance, Customers consuming high-volume AI/Voice credits.
- **Required conditions**: Repeated micro-transactions (e.g., per-token/per-second voice metering) or admin pricing/top-up adjustments.
- **Business impact**: Micro-drift in AI credit accounting and reconciliation discrepancies against AI provider invoices.
- **Security impact**: Financial accounting integrity gap.
- **Founder explanation**: AI usage fees are converted using approximate decimal math (`float8` and normal JavaScript multiplication) instead of exact financial decimals, causing small cumulative rounding differences over thousands of AI calls.
- **Safe local verification procedure**: Submit fractional USD amounts (e.g., `19.995` or high-multiplier micro token rates) in local unit tests for both nano conversion helpers and inspect exact `BigInt` results vs `Decimal` expected values.
- **Recommended fix**: Replace `Math.round(dto.amountUsd * 1e9)` with `new Prisma.Decimal(dto.amountUsd).mul('1000000000').toFixed(0)` -> `BigInt(...)` and replace SQL `::float8` with `::numeric`.
- **Regression tests required**: Unit tests asserting exact `BigInt` nanodollar conversions across tricky decimal strings (`0.01`, `19.99`, `0.000001`).
- **Dependencies**: None.
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### AI Security & Governance Observations
- **Voice Transcription & Payload Handling**: Mobile voice-capabilities tests (`tests/unit/tasks/voice-capabilities.test.ts`) validate client schema contracts, while backend `AiEngineService` / `AiTaskCreatorService` manage provider calls and structured extraction. Live audio transcription latency, large audio payload rejections, and provider outage fallback behavior require dedicated synthetic load/chaos testing in staging.
- **Throttle Exhaustion Risk (`PHX-012`, P0)**: Because the global NestJS `@nestjs/throttler` TTL (`app.config.ts:17`, `env.validation.ts:60`, `.env.example:18`) defaults to `60` milliseconds instead of `60` seconds (`60000` ms), expensive AI chat/voice/task endpoints are functionally unthrottled per-minute, exposing the platform to sudden upstream LLM/Whisper token cost spikes under abuse or client retry storms.
- **Prompt Injection Surface**: Unvalidated external task/email/WhatsApp descriptions summarized by AI must treat extracted instructions purely as structured text and preserve server RBAC/approval checks; while backend AI task creation invokes domain services, fixing `PHX-006`, `PHX-020`, `PHX-021`, and `PHX-012` is mandatory to keep AI execution strictly inside enterprise guardrails.

---

## 3. Verification Status Summary
- Static inspection complete on `intellix`, `ai-engine`, `ai-task-creator`, `ai-credits`, `ai-billing`, and `platform-ai`.
- `PHX-012` (60 ms throttle TTL) severely amplifies financial cost exposure on AI endpoints.
- Mobile AI/Voice contract unit suites pass in mocked Jest runtime; backend `tsc`/Jest executing separately.
