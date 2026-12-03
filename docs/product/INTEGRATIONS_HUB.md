# Integrations Hub

The Integrations Hub connects Intellix.Bot to a person's Google Calendar, to a workspace's own WhatsApp Business number and SMTP server, and to Model Context Protocol (MCP) servers. It also runs an authenticated Intellix.Bot MCP server. Everything is server-authoritative: the web app only displays what the backend allows.

## Where it lives

| Area | Path |
| --- | --- |
| Backend module | `backend/src/modules/integrations-hub/` |
| Migration | `backend/prisma/migrations/20261212000000_integrations_hub/` (12 tables, additive) |
| Web pages | `/integrations`, `/integrations/connected`, `/integrations/activity`, `/integrations/settings` |
| Super Admin | `/super-admin/integrations-hub` (overview, policies, connections, queue) |
| Tests | `backend/test/unit/integrations-hub.spec.ts`, `backend/test/e2e/integrations-hub.e2e-spec.ts` |

## Integrations

### Google Calendar (personal)
- OAuth 2.0 with PKCE. Scopes: `openid email https://www.googleapis.com/auth/calendar.app.created`. This scope only lets the app create its own calendar and manage events in it; other calendars and events are never readable.
- Uses its own OAuth client, separate from Google sign-in, so the two have different client IDs, secrets, consent screens and redirect URIs. Set it at **Super Admin > Integrations Hub > Policies > Google Calendar OAuth client**:
  1. In Google Cloud, enable the Google Calendar API.
  2. Create an OAuth client ID of type Web application (not the sign-in client).
  3. Add the redirect URI shown in the panel, by default `${API_PUBLIC_URL}/integrations/oauth/google-calendar/callback`, and the `calendar.app.created` scope on the consent screen.
  4. Paste the client ID and secret, give a reason, save, then press **Test with Google**.
- The test sends Google a dummy authorization code: Google answers `invalid_grant` for a valid client and `invalid_client` for a wrong ID or secret.
- Storage: the `GOOGLE_CALENDAR_OAUTH` entry of the platform credential store.
  - The secret is encrypted with AES-256-GCM, never returned, and shown only as its last 4 characters.
  - Saving needs `integrations.manage` and a recent sign-in, and every change goes to the integration audit log.
  - `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` are used only when the stored client is switched off or missing.
  - The Google sign-in client (`GOOGLE_OAUTH`) is never used for the calendar.
- Each connection remembers which client it was made with. When the platform replaces the client, connected calendars are marked "Needs reconnecting" instead of failing silently.
- Creates an "Intellix.Bot" calendar and mirrors tasks assigned to the person that have a due date. Completed, cancelled, deleted, archived and unassigned tasks are removed.
- Filters: workspace, project, department, priority, status. Reminders default to 30 minutes and 1 day, up to five. Time zone, event length, overdue handling ("Overdue ·" prefix, red event), and automatic sync can all be set.
- Duplicates are prevented by deterministic event ids and a content hash; an unchanged task makes no Google call.
- Changes arrive through outbox task events; a sweep every 2 minutes catches anything without an event (bulk edits, generated recurrences, deadlines that just passed). Recurring tasks: each generated occurrence is its own event, and the description says how it repeats.
- If the person deletes the calendar in Google, the next full sync recreates it. Revoked access marks the connection "Needs reconnecting".
- Disconnect revokes the Google token, optionally deletes the calendar, and erases stored credentials.

### WhatsApp Business (workspace)
- Meta WhatsApp Business Cloud API: business account ID, phone number ID, Graph API version, permanent access token, app secret.
- Connection test reads the number's display name and quality rating. Template sync pages through `message_templates`.
- Template mapping per notification. Only approved, non-authentication templates can be mapped. A template that needs more variables than a message provides is refused rather than sent with blanks.
- The webhook `/{API}/integrations/webhooks/whatsapp/{connectionId}` verifies the handshake token and `X-Hub-Signature-256`. It updates delivery status (statuses never move backwards) and records STOP/START as workspace-scoped consent.
- Routing covers notification deliveries, invitations, client invitations, project updates, task reminders and scheduled reports.

### SMTP (workspace)
- Host, port, SSL/TLS or STARTTLS (unencrypted is refused), username, password, sender name, sender email, reply-to. Private and internal hosts are refused.
- Connection test, test email, delivery log. Messages through the notification queue keep its retries; failed ones can be retried from the log.

### MCP servers (workspace, client)
- Streamable HTTP (2025-06-18 / 2025-03-26) and the earlier HTTP + SSE transport (2024-11-05).
- Authentication: none, bearer token, custom header, or OAuth 2.1. OAuth discovers its endpoints (RFC 9728 / 8414), registers dynamically (RFC 7591) when allowed, and uses PKCE and resource indicators (RFC 8707).
- Discovery lists tools, resources and prompts. Every capability starts switched off. Per tool you can set read or write access, an approval requirement, AI access, allowed roles and a rate limit.
- Safety:
  - Public HTTPS addresses only; DNS answers are checked against private, loopback, link-local, metadata and NAT64 ranges.
  - Redirects are refused, and response size and time are capped.
  - Tool output is stored and shown as data and never fed into automatic actions.
  - Write tools called by AI always wait for a person to approve. People cannot approve their own requests, except the workspace owner.
- AI features use `GET /workspaces/:id/integrations/mcp-ai-tools` and `POST .../mcp/:id/ai-invoke`. No AI feature in the product calls them yet (AI provider undecided, IDEA-001).

### Intellix.Bot MCP server
- `POST /api/v1/mcp`: Streamable HTTP, JSON responses, stateless. Requires `Authorization: Bearer itx_mcp_…`.
- Tokens are created per person and workspace and shown once; only a SHA-256 hash is stored. Access is read-only, or read and write (which needs `integrations.manage`). Tokens can be limited to certain tools, expire, are rate limited, and can be revoked.
- Tools: `list_tasks`, `get_task`, `list_projects`, `list_ideas`, `list_reports`, `create_task`, `set_task_completed`, `add_task_comment`. Each runs as the token's owner through the existing services, which enforce permissions.
- Requests from browser origins outside `CORS_ALLOWED_ORIGINS` are refused. Every call is logged.

## Platform controls (Super Admin)
Per integration:
- global on or off
- whether workspaces may connect their own
- the required module and a plan allow-list
- fallback policy (`WORKSPACE_CHOICE`, `ALWAYS_FALLBACK`, `NEVER_FALLBACK`)
- a requirement that workspaces use their own credentials (SMTP and WhatsApp)
- connection limit, monthly call limit, cost per call and currency

The page also covers monitoring: connections and health, calls, errors, cost, the queue, message and tool-call totals, and recent errors. Staff can pause a connection with a reason and retry failed jobs. Every change is written to the hash-chained platform audit log.

## Reliability and security
- Credentials are sealed with AES-256-GCM, bound to the connection id. They are masked in responses (last 4 characters) and redacted from activity details and logs.
- Work is queued in `integration_jobs` in PostgreSQL:
  - claimed with conditional updates, so two servers can run the queue safely
  - one waiting job per idempotency key
  - a 5-minute lease
  - exponential retries from 30 seconds up to 1 hour, with jitter
  - errors that retrying cannot fix go straight to dead
- The activity log records configuration, tests, syncs, webhooks, tool runs, approvals and token events, without secrets. Daily usage counters feed limits and cost.
- Permissions:
  - Personal integrations belong to their owner only.
  - Workspace integrations need `integrations.read` to view and `integrations.manage` to change.
  - Personal workspaces cannot hold workspace integrations.

## Environment (new, all optional)
| Variable | Purpose |
| --- | --- |
| `API_PUBLIC_URL` | Public base of the API for OAuth callbacks and webhooks, e.g. `https://api.example.com/api/v1`. Defaults to localhost. |
| `INTEGRATION_WORKER_ENABLED` | `false` stops the integration queue on this server (run it on worker nodes only). |
| `INTEGRATIONS_ALLOW_PRIVATE_NETWORK` | `true` allows local and private addresses outside production, for development only. |
| `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` | Fallback for the Google Calendar OAuth client when none is saved in Super Admin. Never the sign-in client. |
| `INTEGRATIONS_SMTP_ALLOW_SELF_SIGNED` | `true` accepts self-signed SMTP certificates outside production, for tests only. |

`GOOGLE_*_URL`, `GOOGLE_CALENDAR_API_BASE` and `WHATSAPP_GRAPH_API_BASE` exist only so tests can use local stand-ins. They are ignored when `NODE_ENV=production`.

## Needs real credentials to verify
The automated tests use local stand-ins that speak each protocol. The following have not been exercised against the real services:
- Google Calendar: a dedicated Google Calendar OAuth client with the redirect URI added, and a real Google account. The client check itself was run against real Google, which rejected a fake client as expected.
- WhatsApp: a Meta WhatsApp Business account, a system-user token, the app secret, approved templates, and the webhook subscription in the Meta app.
- SMTP: a real mail server and mailbox.
- MCP: a third-party remote MCP server, including one using OAuth and one using the earlier SSE transport.
