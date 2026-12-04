Title: feat(ai): AI engine, AI features, AI management and AI billing

## What

The full AI phase, in one commit (`f410019`):

- **AI Engine** on OpenRouter: live model catalog and prices, per-feature models with fallbacks, retries and timeouts, prompt versions, cache, speech-to-text, cost ledger, encrypted keys, budgets and rate limits.
- **AI features**: AI Task Creator, AI Ideas and AI Reports, from text or voice.
- **Super Admin → AI Management** (11 pages): Overview, API Connections, AI Models, Feature Management, Workspace Management, Usage & Analytics, Limits & Quotas, AI Pricing & Billing, Prompt Templates, Request Logs, Testing & Diagnostics.
- **AI pricing & billing**: charge = provider cost + markup, plus a fee per successful request, times a feature rate (platform-wide or per workspace). Prepaid credits, usage-based (invoiced monthly), included and free modes; unlimited workspaces; an append-only ledger with one charge and at most one refund per request; credit and limit-increase requests with approval; AI invoices in the normal invoice series; USD and INR at historical rates; revenue, profit, trends, forecast and CSV export.
- **Limits** on requests, charges, provider cost, input/output tokens and voice minutes, per day, week, month or year, with a monthly reset day.
- **Workspace view**: Settings → AI usage & billing, read-only, for owners and admins, with requests for more credits or a higher limit.
- AI alerts and billing events go to the workspace owner through the notification system.

Migrations: `20261213000000_ai_engine`, `20261214000000_ai_ideas_reports`, `20261215000000_ai_control_center`, `20261216000000_ai_billing_engine` (all additive).

## Why

Implements the Intellix AI management and billing brief: full Super Admin control of AI infrastructure and pricing, with provider cost and customer charges kept apart, and workspaces limited to viewing usage and asking for more.

## For reviewers

- **Behaviour change**: workspace endpoints that change AI settings, keys, rules or limits now return `403 AI_MANAGED_BY_PLATFORM`; Super Admin sets these per workspace. Existing workspace rules and limits stay in force.
- Provider costs, prices and markups are stripped from every workspace-facing AI response (`RedactAiInternalsInterceptor`); Tasks/Ideas/Reports AI answers no longer include cost.
- **This branch also carries the two Integrations Hub commits** (`f2f046d`, `35f52e5`) from `feat/integrations-hub`, which is not merged into `main` yet. Merge that first, or review them here.
- Tested against a local OpenRouter stand-in only; a run with a real key is still pending (AICC-001).
- Known gaps: `.ai/KNOWN_ISSUES.md` AIB-001..006 (e.g. the monthly budget refusal still shows its USD figure; no payment gateway).

## Testing

- Backend: `tsc` clean; ESLint clean on AI modules; unit `ai-billing-engine` 12/12 and `ai-control-center` 16/16; PostgreSQL E2E `ai-control-center` 47/47, `ai-engine` 36/36, `ai-task-creator` 11/11, `ai-ideas-reports` 14/14, `notification-management` 5/5, `cross-tenant-security` 11/11, `modular-billing` 29/29. Integration suite not rerun.
- Web: `tsc` clean, `npm test` 160/160. Production `next build` not run.
- Browser (isolated servers): Workspace Management, AI Pricing & Billing (approval with a paid invoice), Usage & Analytics, workspace AI usage & billing (invoice PDF download), 375 px without overflow.

After merging: `npx prisma migrate deploy` in `backend/`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
