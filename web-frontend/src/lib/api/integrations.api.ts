import { apiClient } from './client';

export type ProviderKey = 'GOOGLE_CALENDAR' | 'WHATSAPP_CLOUD' | 'SMTP' | 'MCP_CLIENT' | 'MCP_SERVER';
export type Health = 'HEALTHY' | 'DEGRADED' | 'FAILING' | 'NEEDS_ATTENTION' | 'PAUSED' | 'UNKNOWN';

export interface CatalogItem {
  key: ProviderKey;
  name: string;
  vendor: string;
  category: 'CALENDAR' | 'MESSAGING' | 'EMAIL' | 'AI';
  scope: 'PERSONAL' | 'WORKSPACE';
  summary: string;
  capabilities: string[];
  requirements: string[];
  single: boolean;
  availability: { available: boolean; reason: string | null; reasonCode: string | null };
  fallbackPolicy: string;
  requireOwnCredentials: boolean;
  connectionCount: number;
  connectedCount: number;
  health: Health | null;
  canView: boolean;
  canConfigure: boolean;
}

export interface Connection {
  id: string;
  scope: 'PERSONAL' | 'WORKSPACE';
  providerKey: ProviderKey;
  providerName: string;
  workspaceId: string | null;
  name: string;
  status: 'PENDING' | 'CONNECTED' | 'ERROR' | 'NEEDS_REAUTH' | 'DISABLED' | 'DISCONNECTED';
  health: Health;
  isEnabled: boolean;
  externalAccount: string | null;
  config: Record<string, any>;
  credentialHints: Record<string, string>;
  hasCredentials: boolean;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  consecutiveFailures: number;
  createdAt: string;
  stats?: { synced: number; failed: number; pending: number };
}

export interface ActivityItem {
  id: string;
  connectionId: string | null;
  providerKey: string;
  workspaceId: string | null;
  actorLabel: string | null;
  action: string;
  status: 'SUCCESS' | 'FAILED' | 'INFO';
  summary: string;
  detail: unknown;
  durationMs: number | null;
  createdAt: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface MessageLog {
  id: string;
  channel: 'EMAIL' | 'WHATSAPP';
  route: 'WORKSPACE' | 'PLATFORM_FALLBACK';
  source: string;
  recipientMasked: string;
  subject: string | null;
  templateName: string | null;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
  retryable: boolean;
  createdAt: string;
}

export interface JobRow {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  result: any;
  runAfter: string;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
}

export interface WaTemplate {
  id: string;
  name: string;
  language: string;
  category: string | null;
  status: string;
  bodyParamCount: number;
  components: any[];
}

export interface McpCapability {
  id: string;
  kind: 'TOOL' | 'RESOURCE' | 'PROMPT';
  name: string;
  title: string | null;
  description: string | null;
  schema: any;
  isEnabled: boolean;
  accessLevel: 'READ' | 'WRITE';
  requiresApproval: boolean;
  allowAi: boolean;
  allowedRoleKeys: string[];
  rateLimitPerMinute: number;
  isPresent: boolean;
}

export interface McpExecution {
  id: string;
  direction: 'OUTBOUND' | 'INBOUND';
  connectionId: string | null;
  toolName: string;
  requestedVia: 'USER' | 'AI' | 'MCP_CLIENT';
  requestedByName?: string | null;
  approvedByName?: string | null;
  status: string;
  arguments: any;
  result: { text?: string } | null;
  errorMessage: string | null;
  durationMs: number | null;
  createdAt: string;
}

export interface McpToken {
  id: string;
  name: string;
  tokenPrefix: string;
  accessLevel: 'READ' | 'READ_WRITE';
  allowedTools: string[];
  rateLimitPerMinute: number;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  ownerName?: string | null;
  mine?: boolean;
}

export type AssistantStatus = 'ENABLED' | 'DISABLED' | 'PLATFORM_DISABLED' | 'PAUSED' | 'NOT_IN_ROLLOUT' | 'PROVIDER_UNVERIFIED' | 'NO_CONNECTION' | 'NOT_IN_PLAN';

export interface AssistantSettings {
  enabled: boolean;
  platformNumber: boolean;
  workspaceNumber: boolean;
  tasks: boolean;
  ideas: boolean;
  voice: boolean;
  textPerUserPerDay: number;
  voicePerUserPerDay: number;
  requestsPerDay: number;
  repliesPerMonth: number;
  retentionDays: number;
  messageCostsAccepted: boolean;
}

export interface AssistantCost {
  priceStatus: 'CONFIGURED' | 'UNKNOWN';
  currency: string | null;
  messages: number;
  amountMinor: number | null;
}

export interface AssistantBilling {
  /** Null while the platform has not set a price. */
  price: { amountMinor: number; unitSize: number; currency: string } | null;
  nextReply: 'INCLUDED' | 'WALLET' | 'NO_PRICE';
  walletCovers: boolean;
}

export interface AssistantView {
  canManage: boolean;
  settings: AssistantSettings;
  status: Record<'assistant' | 'platformNumber' | 'workspaceNumber' | 'tasks' | 'ideas' | 'platformVoice' | 'workspaceVoice', AssistantStatus>;
  ownNumberConnected: boolean;
  /** Display name or number of the workspace's own connected number. */
  ownNumber: string | null;
  usage: {
    today: { requests: number; voiceNotes: number };
    thisMonth: { replies: number; tasksCreated: number; ideasCreated: number; cost: AssistantCost[] };
  };
  /** Replies from the platform's number. Missing on a server older than this page. */
  billing?: AssistantBilling;
}

export type AssistantChange = Partial<Omit<AssistantSettings, 'messageCostsAccepted'>> & { acceptMessageCosts?: boolean };

export interface TestResult {
  ok: boolean;
  message: string;
  connection?: Connection;
}

const ws = (id: string) => `/workspaces/${id}/integrations`;
const q = (o: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
  return s ? `?${s}` : '';
};
const send = <T>(method: string, path: string, body?: unknown) => apiClient<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export const integrationsApi = {
  catalog: (w: string) => apiClient<CatalogItem[]>(`${ws(w)}/catalog`),
  connections: (w: string) => apiClient<Connection[]>(`${ws(w)}/connections`),
  activity: (w: string, o: { page?: number; providerKey?: string; status?: string; connectionId?: string } = {}) => apiClient<Paged<ActivityItem>>(`${ws(w)}/activity${q(o)}`),
  usage: (w: string) => apiClient<Array<{ day: string; providerKey: string; metric: string; count: number; errorCount: number }>>(`${ws(w)}/usage`),
  jobs: (w: string, id: string) => apiClient<JobRow[]>(`${ws(w)}/connections/${id}/jobs`),
  test: (w: string, id: string) => send<TestResult>('POST', `${ws(w)}/connections/${id}/test`),
  setEnabled: (w: string, id: string, enabled: boolean) => send<Connection>('PATCH', `${ws(w)}/connections/${id}/enabled`, { enabled }),
  disconnect: (w: string, id: string) => send<{ disconnected: boolean; cleanupError: string | null }>('DELETE', `${ws(w)}/connections/${id}`),

  saveSmtp: (w: string, body: Record<string, unknown>, id?: string) => send<Connection>(id ? 'PUT' : 'POST', id ? `${ws(w)}/smtp/${id}` : `${ws(w)}/smtp`, body),
  testEmail: (w: string, id: string, to: string) => send<{ ok: boolean; message: string }>('POST', `${ws(w)}/smtp/${id}/test-email`, { to }),

  saveWhatsApp: (w: string, body: Record<string, unknown>, id?: string) => send<Connection>(id ? 'PUT' : 'POST', id ? `${ws(w)}/whatsapp/${id}` : `${ws(w)}/whatsapp`, body),
  webhookSetup: (w: string, id: string) => apiClient<{ callbackUrl: string; verifyToken: string | null; fields: string[] }>(`${ws(w)}/whatsapp/${id}/webhook`),
  syncTemplates: (w: string, id: string) => send<{ total: number; approved: number; removed: number }>('POST', `${ws(w)}/whatsapp/${id}/templates/sync`),
  templates: (w: string, id: string) => apiClient<WaTemplate[]>(`${ws(w)}/whatsapp/${id}/templates`),
  mapping: (w: string, id: string) => apiClient<WaMappingRow[]>(`${ws(w)}/whatsapp/${id}/mapping`),
  saveMapping: (w: string, id: string, mappings: Array<{ eventKey: string; templateName: string | null; language?: string | null }>) =>
    send<WaMappingRow[]>('PUT', `${ws(w)}/whatsapp/${id}/mapping`, { mappings }),
  /** One approved template from the workspace's own number. Never uses the official sender. */
  testWhatsApp: (w: string, id: string, body: { to: string; eventKey?: string; templateName?: string; language?: string }) =>
    send<{ ok: boolean; status: 'ACCEPTED' | 'FAILED'; message: string; errorCode: string | null; template: { name: string; language: string } }>('POST', `${ws(w)}/whatsapp/${id}/test-message`, body),

  assistant: (w: string) => apiClient<AssistantView>(`${ws(w)}/whatsapp-assistant`),
  updateAssistant: (w: string, body: AssistantChange) => send<AssistantView>('PATCH', `${ws(w)}/whatsapp-assistant`, body),

  messages: (w: string, o: { channel?: string; status?: string; page?: number } = {}) => apiClient<Paged<MessageLog> & { last30Days: Record<string, number> }>(`${ws(w)}/messages${q(o)}`),
  retryMessage: (w: string, id: string) => send<unknown>('POST', `${ws(w)}/messages/${id}/retry`),

  saveMcp: (w: string, body: Record<string, unknown>, id?: string) => send<Connection>(id ? 'PUT' : 'POST', id ? `${ws(w)}/mcp/${id}` : `${ws(w)}/mcp`, body),
  mcpOAuthStart: (w: string, id: string) => send<{ authorizeUrl: string }>('POST', `${ws(w)}/mcp/${id}/oauth/start`),
  discover: (w: string, id: string) => send<{ tools: number; resources: number; prompts: number; removed: number }>('POST', `${ws(w)}/mcp/${id}/discover`),
  capabilities: (w: string, id: string) => apiClient<McpCapability[]>(`${ws(w)}/mcp/${id}/capabilities`),
  updateCapability: (w: string, id: string, capId: string, body: Partial<Pick<McpCapability, 'isEnabled' | 'accessLevel' | 'requiresApproval' | 'allowAi' | 'allowedRoleKeys' | 'rateLimitPerMinute'>>) =>
    send<McpCapability>('PATCH', `${ws(w)}/mcp/${id}/capabilities/${capId}`, body),
  execute: (w: string, id: string, tool: string, args: Record<string, unknown>) => send<McpExecution>('POST', `${ws(w)}/mcp/${id}/execute`, { tool, arguments: args }),
  executions: (w: string, o: { connectionId?: string; status?: string; direction?: string; page?: number } = {}) => apiClient<Paged<McpExecution>>(`${ws(w)}/mcp-executions${q(o)}`),
  decide: (w: string, execId: string, approve: boolean, note?: string) => send<McpExecution>('POST', `${ws(w)}/mcp-executions/${execId}/decision`, { approve, note }),

  tokens: (w: string) => apiClient<{ tools: Array<{ name: string; title: string; description: string; access: 'READ' | 'WRITE' }>; tokens: McpToken[] }>(`${ws(w)}/mcp-server/tokens`),
  createToken: (w: string, body: { name: string; accessLevel: 'READ' | 'READ_WRITE'; expiresInDays?: number; allowedTools?: string[] }) => send<McpToken & { token: string }>('POST', `${ws(w)}/mcp-server/tokens`, body),
  revokeToken: (w: string, id: string) => send<McpToken>('DELETE', `${ws(w)}/mcp-server/tokens/${id}`),

  calendar: () => apiClient<{ connection: Connection | null; setup: { configured: boolean; redirectUri: string } }>('/me/integrations/google-calendar'),
  calendarConnect: (returnPath: string) => send<{ authorizeUrl: string }>('POST', '/me/integrations/google-calendar/connect', { returnPath }),
  calendarSettings: (id: string, body: Record<string, unknown>) => send<Connection>('PATCH', `/me/integrations/google-calendar/${id}/settings`, body),
  calendarResync: (id: string) => send<{ jobId: string }>('POST', `/me/integrations/google-calendar/${id}/resync`),
  calendarHistory: (id: string) => apiClient<{ jobs: JobRow[]; failedLinks: Array<{ taskId: string; lastError: string | null; failureCount: number; updatedAt: string }> }>(`/me/integrations/google-calendar/${id}/history`),
  personalTest: (id: string) => send<TestResult>('POST', `/me/integrations/connections/${id}/test`),
  personalEnabled: (id: string, enabled: boolean) => send<Connection>('PATCH', `/me/integrations/connections/${id}/enabled`, { enabled }),
  personalDisconnect: (id: string) => send<{ disconnected: boolean; cleanupError: string | null }>('DELETE', `/me/integrations/connections/${id}`),
};

/** Field messages from a 400 response, keyed by field name. */
/** One notification and the workspace template it is sent with (registry-driven, validated on save). */
export interface WaMappingRow {
  key: string;
  label: string;
  category?: string | null;
  module?: string | null;
  mapping: { name: string; language: string } | null;
  providedParamCount?: number | null;
  templateParamCount?: number | null;
  templateStatus?: string | null;
  validation?: 'UNMAPPED' | 'OK' | 'TEMPLATE_MISSING' | 'TEMPLATE_NOT_APPROVED' | 'PARAMETER_MISMATCH';
}

export function fieldErrors(err: unknown): Record<string, string> {
  const issues = (err as { errors?: any })?.errors?.fieldIssues;
  if (!Array.isArray(issues)) return {};
  return Object.fromEntries(issues.filter((i: any) => i?.field).map((i: any) => [String(i.field), String(i.message || '')]));
}
