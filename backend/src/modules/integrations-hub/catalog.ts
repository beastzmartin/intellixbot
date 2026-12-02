/**
 * Integrations the hub can connect. Each entry is backed by working code in this module; nothing here is a placeholder.
 */
export type IntegrationProviderKey = 'GOOGLE_CALENDAR' | 'WHATSAPP_CLOUD' | 'SMTP' | 'MCP_CLIENT' | 'MCP_SERVER';
export type IntegrationScope = 'PERSONAL' | 'WORKSPACE';
export type IntegrationCategory = 'CALENDAR' | 'MESSAGING' | 'EMAIL' | 'AI';

export interface IntegrationDefinition {
  key: IntegrationProviderKey;
  name: string;
  vendor: string;
  category: IntegrationCategory;
  scope: IntegrationScope;
  summary: string;
  /** Lines shown in the detail drawer: what the integration does and what it does not do. */
  capabilities: string[];
  /** One connection per owner (user or workspace) when true. */
  single: boolean;
  /** What a person must have from the vendor before connecting. */
  requirements: string[];
}

export const INTEGRATION_CATALOG: IntegrationDefinition[] = [
  {
    key: 'GOOGLE_CALENDAR',
    name: 'Google Calendar',
    vendor: 'Google',
    category: 'CALENDAR',
    scope: 'PERSONAL',
    summary: 'Puts the tasks assigned to you, with due dates, on a dedicated Intellix.Bot calendar.',
    capabilities: [
      'Creates a separate "Intellix.Bot" calendar and only writes to it',
      'Never reads your existing calendars or events',
      'Updates events when a task, its deadline or its assignees change',
      'Removes events when a task is completed, deleted or unassigned',
      'Reminders 30 minutes and 1 day before, adjustable',
      'Filters by workspace, project, department, priority and status',
    ],
    single: true,
    requirements: ['A Google account', 'Google sign-in configured by the platform'],
  },
  {
    key: 'WHATSAPP_CLOUD',
    name: 'WhatsApp Business',
    vendor: 'Meta',
    category: 'MESSAGING',
    scope: 'WORKSPACE',
    summary: "Sends this workspace's WhatsApp notifications from your own WhatsApp Business number.",
    capabilities: [
      'Uses your WhatsApp Business Cloud API account and approved templates',
      'Template sync and mapping to Intellix.Bot notifications',
      'Delivery and read status through a verified webhook',
      'Message history, retries of failed messages and usage',
      'Honours opt-outs (STOP) per workspace',
      'Optional fallback to the platform sender',
    ],
    single: true,
    requirements: ['WhatsApp Business Account ID', 'Phone number ID', 'Permanent access token', 'App secret for webhook signatures'],
  },
  {
    key: 'SMTP',
    name: 'SMTP email',
    vendor: 'Any SMTP server',
    category: 'EMAIL',
    scope: 'WORKSPACE',
    summary: "Sends this workspace's email from your own mail server and address.",
    capabilities: [
      'SSL/TLS (port 465) and STARTTLS (port 587)',
      'Your sender name, address and reply-to',
      'Connection test and test email',
      'Used for notifications, invitations, reminders, approvals and reports',
      'Delivery log, queue and retries',
      'Optional fallback to the platform mail server',
    ],
    single: true,
    requirements: ['SMTP host and port', 'Username and password (or app password)', 'A sender address the server may send as'],
  },
  {
    key: 'MCP_CLIENT',
    name: 'MCP servers',
    vendor: 'Model Context Protocol',
    category: 'AI',
    scope: 'WORKSPACE',
    summary: 'Connects remote MCP servers so approved tools can be used from Intellix.Bot.',
    capabilities: [
      'Streamable HTTP and the earlier HTTP + SSE transport',
      'OAuth, bearer token or custom header authentication',
      'Discovers tools, resources and prompts',
      'Every tool starts switched off; read or write access per tool',
      'Approval before sensitive tools run, rate limits and execution log',
      'Blocks private and internal network addresses',
    ],
    single: false,
    requirements: ['The server URL', 'Credentials if the server requires them'],
  },
  {
    key: 'MCP_SERVER',
    name: 'Intellix.Bot MCP server',
    vendor: 'Intellix.Bot',
    category: 'AI',
    scope: 'WORKSPACE',
    summary: 'Lets AI assistants you trust read and update this workspace through MCP, within your permissions.',
    capabilities: [
      'Personal access tokens, read-only or read and write',
      'Tasks, projects, ideas and reports you are allowed to see',
      'Every call is checked against your workspace permissions',
      'Rate limits and a log of every call',
      'Revoke a token at any time',
    ],
    single: false,
    requirements: ['An MCP-capable assistant that supports Streamable HTTP and bearer tokens'],
  },
];

export const CATALOG_MAP = new Map(INTEGRATION_CATALOG.map((d) => [d.key, d]));

export function isProviderKey(v: string): v is IntegrationProviderKey {
  return CATALOG_MAP.has(v as IntegrationProviderKey);
}

/** Reminder defaults for calendar events: 30 minutes and 1 day before the deadline. */
export const DEFAULT_CALENDAR_REMINDERS = [30, 1440];

/** Notification events a workspace may route through its own WhatsApp templates. */
export const WHATSAPP_MAPPABLE_EVENTS: Array<{ key: string; label: string }> = [
  { key: 'task.assigned', label: 'Task assigned' },
  { key: 'task.due_soon', label: 'Task due soon' },
  { key: 'task.reminder.triggered', label: 'Task reminder' },
  { key: 'task.overdue', label: 'Task overdue' },
  { key: 'task.completed', label: 'Task completed' },
  { key: 'approval.requested', label: 'Approval requested' },
  { key: 'approval.approved', label: 'Approval approved' },
  { key: 'approval.rejected', label: 'Approval rejected' },
  { key: 'workspace.invitation', label: 'Workspace invitation' },
  { key: 'project.status.changed', label: 'Project update' },
  { key: 'report.ready_for_download', label: 'Report ready' },
];
