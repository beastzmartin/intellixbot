import {z} from 'zod';

/**
 * Automation Studio Parts 6–7 contracts shared with the web client: run history, one run with its steps, a message
 * step's per-recipient delivery states, templates and analytics. The server decides every state and withholds money
 * fields from people without billing access (`restricted` names what was withheld); schemas accept extra fields.
 */
const nstr = z.string().nullable();

export const HistoryRunSchema = z
  .object({
    id: z.string(),
    ruleId: z.string(),
    ruleName: z.string(),
    version: z.number(),
    triggerKind: z.string(),
    ranAs: z.object({userId: z.string(), name: nstr}),
    status: z.string(),
    failureCode: nstr,
    pausedReason: nstr,
    createdAt: z.string(),
    durationMs: z.number().nullable(),
    steps: z.object({
      total: z.number(),
      failed: z.number(),
      skipped: z.number(),
      retries: z.number(),
      modules: z.array(z.string()),
    }),
    billing: z
      .object({
        status: z.string(),
        charges: z
          .array(
            z.object({
              currency: z.string(),
              spentMinor: z.number(),
              pendingMinor: z.number(),
              refundedMinor: z.number(),
            }),
          )
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type HistoryRun = z.infer<typeof HistoryRunSchema>;

export const HistoryPageSchema = z
  .object({
    runs: z.array(HistoryRunSchema),
    nextCursor: nstr,
    billingVisible: z.boolean(),
    restricted: z.array(z.string()),
  })
  .passthrough();
export type HistoryPage = z.infer<typeof HistoryPageSchema>;

export const RunStepSchema = z
  .object({
    id: z.string(),
    nodeId: z.string(),
    capability: z.string(),
    status: z.string(),
    takenPort: nstr,
    failureCode: nstr,
    heldReason: nstr,
    durationMs: z.number().nullable().optional(),
    retries: z.number().optional(),
  })
  .passthrough();
export type RunStep = z.infer<typeof RunStepSchema>;

export const RunViewSchema = z
  .object({
    id: z.string(),
    ruleId: z.string(),
    ranAs: z.object({userId: z.string(), name: nstr}).optional(),
    execution: z.object({status: z.string(), failureCode: nstr, pausedReason: nstr}).passthrough(),
    steps: z.array(RunStepSchema),
  })
  .passthrough();
export type RunView = z.infer<typeof RunViewSchema>;

export const StepDeliverySchema = z
  .object({
    id: z.string(),
    channel: z.string(),
    state: z.string(),
    recipient: z.object({userId: z.string(), name: nstr}).nullable(),
    errorCode: nstr.optional(),
  })
  .passthrough();
export type StepDelivery = z.infer<typeof StepDeliverySchema>;
export const StepDeliveriesSchema = z
  .object({runId: z.string(), stepId: z.string(), costVisible: z.boolean(), deliveries: z.array(StepDeliverySchema)})
  .passthrough();
export type StepDeliveries = z.infer<typeof StepDeliveriesSchema>;

export const TemplateSummarySchema = z
  .object({
    id: z.string(),
    key: z.string(),
    scope: z.enum(['GLOBAL', 'WORKSPACE']),
    name: z.string(),
    description: nstr,
    category: z.string(),
    steps: z.number(),
    available: z.boolean(),
    reasons: z.array(z.string()),
  })
  .passthrough();
export const TemplateListSchema = z
  .object({templates: z.array(TemplateSummarySchema), categories: z.array(z.string())})
  .passthrough();
export type TemplateList = z.infer<typeof TemplateListSchema>;

export const MetricsSchema = z
  .object({
    performance: z
      .object({
        runs: z.number(),
        succeeded: z.number(),
        failed: z.number(),
        successRate: z.number().nullable(),
      })
      .passthrough(),
    blocked: z.object({runs: z.number(), pausedRuns: z.number()}),
    restricted: z.array(z.string()),
    billingVisible: z.boolean(),
  })
  .passthrough();
export type Metrics = z.infer<typeof MetricsSchema>;

const DELIVERY_TEXT: Record<string, string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  WAITING_QUIET_HOURS: 'Waiting for quiet hours to end',
  RETRYING: 'Retrying',
  ACCEPTED_BY_PROVIDER: 'Accepted by the provider',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Not sent',
  NOT_SENT: 'Not sent (preference, access or policy)',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  NEEDS_REVIEW: 'Outcome unknown: an administrator will confirm it',
};
export const deliveryStateText = (state: string): string =>
  DELIVERY_TEXT[state] ?? state.replace(/_/g, ' ').toLowerCase();
export const deliverySemantic = (state: string): 'success' | 'warning' | 'neutral' =>
  ['SENT', 'DELIVERED', 'READ', 'ACCEPTED_BY_PROVIDER'].includes(state)
    ? 'success'
    : ['FAILED', 'NEEDS_REVIEW', 'EXPIRED', 'NOT_SENT', 'RETRYING'].includes(state)
      ? 'warning'
      : 'neutral';
export const isMessageStep = (s: Pick<RunStep, 'capability'>): boolean =>
  s.capability.startsWith('notifications.action.send_message@');

/** 850 ms, 12.3 s, 4 min. */
export function formatRunDuration(ms: number | null | undefined): string {
  if (ms == null) {
    return '—';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  return `${Math.round(ms / 60_000)} min`;
}

export interface RunTransaction {
  id: string;
  direction: string;
  amountMinor: number;
}
/** Ledger entries the server attached to a step (present only for people with billing access). */
export function runStepTransactions(step: RunStep): RunTransaction[] {
  const raw = (step as {transactions?: unknown}).transactions;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (t): t is RunTransaction =>
      typeof t === 'object' &&
      t !== null &&
      typeof (t as RunTransaction).id === 'string' &&
      typeof (t as RunTransaction).amountMinor === 'number',
  );
}
