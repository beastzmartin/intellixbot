/**
 * Integrations hub response shapes (backend integrations-hub). Credentials never reach the app: the server
 * returns `hasCredentials` and short `credentialHints` only. Unknown fields are dropped.
 */
import {z} from 'zod';

const nstr = z.string().nullable().optional();

export const HEALTH_VALUES = ['HEALTHY', 'DEGRADED', 'NEEDS_ATTENTION', 'FAILING', 'PAUSED', 'UNKNOWN'] as const;
export type ConnectionHealth = (typeof HEALTH_VALUES)[number];
const HealthSchema = z.string().transform(v => ((HEALTH_VALUES as readonly string[]).includes(v) ? (v as ConnectionHealth) : 'UNKNOWN'));

export const CatalogEntrySchema = z.object({
  key: z.string(),
  name: z.string(),
  vendor: z.string(),
  category: z.string(),
  scope: z.enum(['PERSONAL', 'WORKSPACE']),
  summary: z.string(),
  capabilities: z.array(z.string()).default([]),
  requirements: z.array(z.string()).default([]),
  single: z.boolean().optional(),
  availability: z.object({available: z.boolean(), reason: nstr, reasonCode: nstr}),
  connectionCount: z.number().default(0),
  connectedCount: z.number().default(0),
  health: HealthSchema.nullable().optional(),
  canView: z.boolean(),
  canConfigure: z.boolean(),
});
export type CatalogEntry = z.infer<typeof CatalogEntrySchema>;
export const CatalogSchema = z.array(CatalogEntrySchema);

export const ConnectionSchema = z.object({
  id: z.string(),
  scope: z.enum(['PERSONAL', 'WORKSPACE']),
  providerKey: z.string(),
  providerName: z.string(),
  category: nstr,
  name: nstr,
  status: z.string(),
  health: HealthSchema,
  isEnabled: z.boolean(),
  externalAccount: nstr,
  credentialHints: z.record(z.string()).optional().default({}),
  hasCredentials: z.boolean().optional(),
  tokenExpiresAt: nstr,
  lastCheckedAt: nstr,
  lastSuccessAt: nstr,
  lastSyncAt: nstr,
  lastError: nstr,
  lastErrorAt: nstr,
  consecutiveFailures: z.number().optional().default(0),
  createdAt: z.string(),
});
export type Connection = z.infer<typeof ConnectionSchema>;
export const ConnectionListSchema = z.array(ConnectionSchema);

export const ConnectionTestSchema = z.object({ok: z.boolean(), message: z.string(), connection: ConnectionSchema.optional()});

export const JobSchema = z.object({
  id: z.string(),
  kind: z.string(),
  status: z.string(),
  attempts: z.number(),
  maxAttempts: z.number(),
  lastError: nstr,
  runAfter: nstr,
  startedAt: nstr,
  finishedAt: nstr,
  createdAt: z.string(),
});
export type IntegrationJob = z.infer<typeof JobSchema>;
export const JobListSchema = z.array(JobSchema);

export const ActivitySchema = z.object({
  id: z.string(),
  connectionId: nstr,
  providerKey: z.string(),
  actorLabel: nstr,
  action: z.string(),
  status: z.string(),
  summary: z.string(),
  durationMs: z.number().nullable().optional(),
  createdAt: z.string(),
});
export type ActivityRow = z.infer<typeof ActivitySchema>;
export const ActivityPageSchema = z.object({items: z.array(ActivitySchema), total: z.number(), page: z.number(), pageSize: z.number()});
export type ActivityPage = z.infer<typeof ActivityPageSchema>;

export const McpExecutionSchema = z.object({
  id: z.string(),
  connectionId: nstr,
  toolName: z.string(),
  status: z.string(),
  direction: z.string().optional(),
  arguments: z.unknown().optional(),
  errorMessage: nstr,
  requestedBy: nstr,
  requestedByName: nstr,
  approvedByName: nstr,
  createdAt: z.string(),
});
export type McpExecution = z.infer<typeof McpExecutionSchema>;
export const McpExecutionPageSchema = z.object({items: z.array(McpExecutionSchema), total: z.number()});

export const CalendarStatusSchema = z.object({
  connection: ConnectionSchema.extend({stats: z.object({synced: z.number(), failed: z.number(), pending: z.number()}).optional()}).nullable(),
  setup: z.object({configured: z.boolean()}),
});
export type CalendarStatus = z.infer<typeof CalendarStatusSchema>;
export const AuthorizeUrlSchema = z.object({authorizeUrl: z.string()});
