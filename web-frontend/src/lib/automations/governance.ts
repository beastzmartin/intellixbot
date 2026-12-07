/**
 * Automation Studio Part 7: templates, Testing Studio, history/analytics and controls. Types mirror the backend
 * (`automations/governance/*`); every state and every money figure is decided by the server. Money fields are
 * absent unless the viewer has billing.view, and `restricted` names what was withheld.
 */

export interface TemplatePlaceholder {
  key: string;
  nodeId: string | null;
  field: string;
  label: string;
  type: string;
  entity: string | null;
  required: boolean;
}
export interface TemplateSummary {
  id: string;
  key: string;
  scope: 'GLOBAL' | 'WORKSPACE';
  name: string;
  description: string | null;
  category: string;
  version: number;
  builtIn: boolean;
  placeholders: TemplatePlaceholder[];
  steps: number;
  capabilities: string[];
  available: boolean;
  reasons: string[];
}
export interface TemplateList {
  templates: TemplateSummary[];
  categories: string[];
  globalTemplatesEnabled: boolean;
}

export type SimStatus = 'WOULD_RUN' | 'WOULD_SKIP' | 'NOT_REACHED' | 'WOULD_FAIL' | 'WOULD_PAUSE' | 'WOULD_NOT_RUN';
export interface SimStep {
  nodeId: string;
  name: string | null;
  kind: string;
  capability: string;
  status: SimStatus;
  port: string | null;
  reason: string | null;
  input: Record<string, unknown> | null;
  pricing: { kind: string; amountMinor?: number; currency?: string | null; fundsRefusal?: string | null } | null;
  recipients: Record<string, unknown> | null;
}
export interface SimulationResult {
  simulated: true;
  sideEffects: 'NONE';
  label: string;
  scenarioTime: string;
  outcome: 'WOULD_SUCCEED' | 'WOULD_FAIL' | 'WOULD_PAUSE';
  steps: SimStep[];
  branches: Array<{ nodeId: string; port: string }>;
  skipped: string[];
  cost: {
    chargeable: Array<{ currency: string | null; amountMinor: number }>;
    includedSteps: number;
    serviceMetered: Array<{ nodeId: string; meterKey: string; owner: string }>;
    unknownSteps: string[];
    restricted?: boolean;
  };
  fingerprint: string;
  billingVisible: boolean;
  version: string;
}
export interface SimulationRequest {
  source?: 'DRAFT' | 'ACTIVE' | 'DEFINITION';
  definition?: unknown;
  input?: { kind: 'SAMPLE' | 'RECORD'; trigger?: Record<string, string | number | boolean | null>; task?: Record<string, unknown>; taskId?: string };
  scenarioTime?: string;
  waitOutcomes?: Record<string, string>;
}

export interface HistoryRun {
  id: string;
  ruleId: string;
  ruleName: string;
  version: number;
  triggerKind: string;
  ranAs: { userId: string; name: string | null };
  status: string;
  failureCode: string | null;
  pausedReason: string | null;
  createdAt: string;
  durationMs: number | null;
  steps: { total: number; failed: number; skipped: number; retries: number; modules: string[] };
  billing: {
    status: string;
    charges?: Array<{ currency: string; spentMinor: number; pendingMinor: number; refundedMinor: number }>;
    transactions?: Array<{ id: string; direction: string; amountMinor: number; link: string }>;
  };
}
export interface HistoryPage {
  runs: HistoryRun[];
  nextCursor: string | null;
  billingVisible: boolean;
  restricted: string[];
  retentionCutoff: string | null;
}
export interface Metrics {
  window: { from: string; to: string; tz: string; fromLocal: string; toLocal: string };
  performance: { runs: number; succeeded: number; failed: number; open: number; successRate: number | null; durationMs: { p50: number | null; p95: number | null } };
  reliability: { steps: number; retriedSteps: number; retries: number; failedSteps: number; deadLetters: number; heldSteps: number; billingReviews: number };
  blocked: { runs: number; pausedRuns: number };
  failures: Array<{ code: string; n: number }>;
  daily: Array<{ day: string; runs: number; failed: number; blocked: number }>;
  modules: Array<{ module: string; steps: number; failed: number }>;
  perWorkflow: Array<{ ruleId: string; name: string; runs: number; failed: number; avgDurationMs: number | null }>;
  restricted: string[];
  billingVisible: boolean;
  links: Record<string, string>;
  spend?: {
    totals: Array<{ currency: string; spent: number; refunded: number; pending: number }>;
    pendingReconciliation: { stepsInReview: number; explanation: string };
  };
  budget?: { monthlyBudgetMinor: number | null; monthlyUsedMinor: number; utilization: number | null; currency: string | null; paused: boolean };
  perWorkflowSpend?: Array<{ ruleId: string; currency: string; spentMinor: number; budgetMinor: number | null }>;
}

export interface AccessList {
  roleKeys: string[];
  userIds: string[];
  departmentIds: string[];
}
export interface WorkspaceControls {
  workspaceId: string;
  revision: number;
  settings: Record<string, unknown>;
  platform: Record<string, unknown>;
  effective: {
    enabled: boolean;
    executionPaused: boolean;
    executionPausedBy: 'PLATFORM' | 'WORKSPACE' | null;
    maxActiveRules: number | null;
    allowedChannels: string[] | null;
    aiStepsPerDay: number | null;
    messageStepsPerDay: number | null;
    limitedBy: Record<string, string>;
  };
  executionPause: { paused: boolean; by: string | null; reason: string | null; canLift: boolean };
  businessCalendar: { timezone: string; workingDays: number[]; holidays: string[]; start: string; end: string };
  spending: null | {
    paused: boolean;
    monthlyBudgetMinor: number | null;
    dailyLimitMinor: number | null;
    maxPerRunMinor: number | null;
    warnAtPercents: number[];
    platformSpendPaused: boolean;
  };
  restricted: string[];
  permissions: { canManage: boolean; canManageSpending: boolean };
}

const SIM_TEXT: Record<SimStatus, string> = {
  WOULD_RUN: 'Would run',
  WOULD_SKIP: 'Would be skipped',
  NOT_REACHED: 'Not reached (other branch)',
  WOULD_FAIL: 'Would fail',
  WOULD_PAUSE: 'Would pause',
  WOULD_NOT_RUN: 'Would not run',
};
export const simStatusText = (s: SimStatus) => SIM_TEXT[s];
export const simTone = (s: SimStatus): 'success' | 'secondary' | 'destructive' | 'warning' =>
  s === 'WOULD_RUN' ? 'success' : s === 'WOULD_FAIL' ? 'destructive' : s === 'WOULD_PAUSE' ? 'warning' : 'secondary';

/** Readable reason codes (server codes stay stable; this is presentation only). */
export function reasonText(code: string | null | undefined): string {
  if (!code) return '';
  const known: Record<string, string> = {
    BRANCH_NOT_TAKEN: 'The condition chose the other branch',
    RUN_FAILED: 'An earlier step failed',
    WAITS_FOR_PAUSED_STEP: 'Waits for a paused step',
    INSUFFICIENT_FUNDS: 'Not enough wallet balance',
    BUDGET_EXCEEDED: 'Monthly automation budget used up',
    SPEND_PAUSED: 'Automation spending is paused',
    RULE_BUDGET_EXCEEDED: 'This automation used its budget',
    RUN_LIMIT_EXCEEDED: 'Over the limit for one run',
    DAILY_LIMIT_EXCEEDED: 'Over today’s limit',
    MESSAGE_QUOTA_EXCEEDED: 'Daily message limit reached',
    AI_QUOTA_EXCEEDED: 'Daily AI step limit reached',
    CAPABILITY_BLOCKED_BY_POLICY: 'Not allowed by the automation policy',
    MODULE_BLOCKED_BY_POLICY: 'Module not allowed by the automation policy',
    CHANNEL_BLOCKED_BY_POLICY: 'Channel not allowed by the automation policy',
    ASSUMED_EVENT_ARRIVES: 'Assumes the event arrives',
    ASSUMED_TIMEOUT: 'Assumes it times out',
    SUBWORKFLOW_NOT_EXPANDED: 'The sub-workflow is not simulated',
  };
  if (code.startsWith('CAPABILITY_UNAVAILABLE')) return 'Not available in this workspace';
  return known[code] ?? code.replace(/_/g, ' ').toLowerCase();
}

/** Duration for tables: 850 ms, 12.3 s, 4 min. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}

/** Placeholder values for a clone: drop blanks so the server leaves them unfilled. */
export function placeholderValues(placeholders: TemplatePlaceholder[], raw: Record<string, string | string[]>) {
  const out: Record<string, string | string[]> = {};
  for (const p of placeholders) {
    const v = raw[p.key];
    if (Array.isArray(v) ? v.length : v) out[p.key] = v;
  }
  return out;
}
