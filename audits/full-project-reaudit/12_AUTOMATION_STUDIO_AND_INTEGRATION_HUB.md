# 12 — Automation Studio and Integration Hub

> **Audit Scope**: Simple & visual Automation Rules/Workflows (`automation-rules`, `automation-runtime`, `automation-actions`, `automation-webhooks`), transactional outbox dispatch (`outbox.service.ts`), Integration Hub catalog (`integrations-hub/catalog.ts`), MCP integration (`mcp-connections`, `mcp-server`), SSRF protections (`net-guard.ts`, `database-host-guard.ts`), and external database connector guards (`databases.controller.ts`).  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-012`, `PHX-018`, `PHX-030`, `PHX-031`, `PHX-038`.

---

## 1. Module Coverage & Architectural Assessment

Automation & Integrations encompass:
- Event-driven Outbox (`backend/src/modules/events/outbox.service.ts:168-270`)
- Runtime Execution Engine (`automation-runtime.service.ts:155-308,380-580`)
- Rule Authoring & Webhook Handlers (`automation-rules.service.ts:515-615`, `automation-actions.service.ts:1-340,560-665`, `automation-webhooks.service.ts:100-209`)
- External Connector Security (`net-guard.ts:1-224`, `database-host-guard.ts:1-103`)
- MCP Client/Server Platform (`mcp-connections.service.ts:70-160,410-510`, `mcp-server.service.ts:210-310,369-467`)
- Integration Catalog (`integrations-hub/catalog.ts:1-100`)

Notable strengths verified:
- **`DatabaseHostGuard` (`database-host-guard.ts:1-103`)** explicitly guards outbound database host connections against private/loopback ranges with stricter resolution handling than generic web fetches.
- **No Fake Slack Integration Implementation**: Inspection of `integrations-hub/catalog.ts` confirms Slack is **not** falsely mocked as a working connector in the backend catalog; however, `mobile-frontend`'s `featureParityRegistry.ts:331-335` inaccurately still advertises a Slack integration (`PHX-038`, P2).

Remaining defects across runtime governance, outbound SSRF, MCP CORS, and development-fallback SSRF guards:
1. **Active Automation Execution Ignores Disabled Target Modules (`PHX-031`, P2)** (`automation-runtime.service.ts:208-305`).
2. **SSRF DNS-Rebinding TOCTOU in `guardedFetch` + Unconstrained MCP Server CORS (`PHX-030`, P2)**.
3. **SSRF Policy Weakening Under Default `NODE_ENV=development` (`PHX-018`, P1)** (`net-guard.ts:18-20`).

---

## 2. Detailed Findings

### PHX-030 — Outbound `guardedFetch` lacks DNS-pinned IP connection (DNS-rebinding TOCTOU) & `McpServerController` has unconstrained CORS
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: SSRF Guard (`net-guard.ts`) & MCP Server (`mcp-server`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/common/network/net-guard.ts` (path verified via Code Map `net-guard.ts`), `backend/src/modules/mcp-server/...`
- **Exact line numbers**: `net-guard.ts:160-176`; `mcp-server.service.ts:210-310,369-467` (and `McpServerController` CORS config)
- **Relevant function or component**: `guardedFetch` (`assertPublicHost` -> `fetch`); `McpServerController` CORS configuration
- **Root cause**:
  1. `guardedFetch` validates `assertPublicHost(url)` via DNS lookup and then passes the original hostname URL string to `fetch(url)`. A malicious external DNS server returning TTL=0 (`1.2.3.4` on first lookup, `169.254.169.254` or `127.0.0.1` milliseconds later on `fetch`'s own DNS resolution) bypasses the public-IP guard (classic DNS-rebinding TOCTOU — unlike `database-host-guard.ts`).
  2. `McpServerController` exposes unconstrained CORS origin configuration.
- **Current behavior**: Outbound webhook/automation HTTP requests and MCP remote calls protected by `guardedFetch` are theoretically vulnerable to DNS rebinding toward VPC metadata IPs (`169.254.169.254`), Docker Redis/PostgreSQL, or localhost services.
- **Expected behavior**: Resolve and validate the destination IP once, connect directly via resolved IP using custom undici/http Agent dispatcher (preserving original `Host` header and TLS SNI `servername`), disable redirects or re-validate every redirect hop via the same pinned connector, and restrict MCP CORS origins explicitly.
- **Affected roles**: Any workspace admin/automation author configuring outbound webhook URLs or MCP server connections.
- **Required conditions**: Attacker controls an authoritative DNS server for a custom domain and triggers an automation webhook or MCP test fetch.
- **Business impact**: Potential exposure of internal cloud/VPS metadata or unauthenticated localhost services in cloud/container deployments.
- **Security impact**: SSRF protection bypass via DNS rebinding; permissive cross-origin exposure on MCP server endpoints.
- **Founder explanation**: When automation webhooks check whether an external web address is safe (not pointing inside our private servers), the check and the actual request look up the address separately — a trick DNS server could swap the safe public IP for an internal server IP in the split second between checking and connecting.
- **Safe local verification procedure**: Unit-test `guardedFetch` with a mocked DNS resolver returning a public IP on the 1st `dns.lookup` call and `127.0.0.1` on the 2nd call; confirm `guardedFetch` blocks or pins the 1st validated IP instead of re-resolving.
- **Recommended fix**: Pin the validated IP address from `assertPublicHost` into an Undici/Node dispatcher (`connect: { lookup }` returning the pinned validated IP, plus manual redirect re-validation), and replace permissive MCP CORS with an explicit allowed-origin policy.
- **Regression tests required**: Unit test mocking two-phase DNS resolution (public -> private) verifying `guardedFetch` does not connect to the private IP; CORS header regression test on MCP server routes.
- **Dependencies**: Related to `PHX-018` (`net-guard.ts:18-20` dev mode check).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source — unverified at runtime.

---

### PHX-031 (Automation Scope) — Automation runtime executes active rules even after the target workspace module is disabled
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source
- **Module**: Automation Runtime (`automation-runtime`)
- **Affected platform**: Backend
- **Exact file path**: `backend/src/modules/automation/automation-runtime.service.ts` (exact verified service `automation-runtime.service.ts`)
- **Exact line numbers**: `208-305`
- **Relevant function or component**: `AutomationRuntimeService` rule dispatch/evaluation path
- **Root cause**: `AutomationRuntimeService` filters rules by workspace and `isActive`/published status, but does not cross-check whether the workspace's target module entitlement/flag (or feature module) for the rule's trigger/action domain remains enabled.
- **Current behavior**: If a workspace admin disables a module (or downgrades/loses a module entitlement such as HRMS or Location), previously published automation rules tied to that module continue firing in the background when internal events fire.
- **Expected behavior**: Check `SubscriptionService` / workspace enabled modules before dispatching rule triggers and executing module-bound actions, pausing or cleanly skipping disabled-module executions with explicit audit/execution logs.
- **Affected roles**: Workspace Admins, Subscription Managers, Automation Admins.
- **Required conditions**: Rule published -> target module subsequently disabled or plan downgraded -> triggering event arrives.
- **Business impact**: Confusing "ghost" notifications/webhooks/mutations occurring in features the customer intentionally turned off or no longer pays for.
- **Security impact**: Module-entitlement bypass via pre-existing automation rules.
- **Founder explanation**: If a company turns off a module (or downgrades its plan), automated rules created earlier for that module keep running quietly in the background anyway.
- **Safe local verification procedure**: Publish a rule in a local workspace, disable the relevant module on the workspace settings/subscription, emit the trigger event to the outbox, and observe execution log creation.
- **Recommended fix**: Enforce workspace module-enablement & subscription entitlement verification inside `AutomationRuntimeService` immediately prior to queuing/executing each rule action.
- **Regression tests required**: Integration test publishing an automation rule, disabling its module/feature entitlement, emitting the trigger event, and asserting skipped execution with a clear `MODULE_DISABLED` audit status.
- **Dependencies**: Integrates with `SubscriptionService`.
- **Previously reported**: New in Phoenix audit (addresses Edge Case §30 directly).
- **Current verification status**: Confirmed in source — unverified at runtime.

---

## 3. Verification Status Summary
- `outbox.service.ts`, `automation-runtime.service.ts`, `automation-actions.service.ts`, `automation-rules.service.ts`, `automation-webhooks.service.ts`, `mcp-connections.service.ts`, `mcp-server.service.ts`, `net-guard.ts`, and `database-host-guard.ts` audited.
- Backend `NODE_ENV` guard risk (`PHX-018`) directly impacts `net-guard.ts:18-20` when deployed without explicit `NODE_ENV=production`.
