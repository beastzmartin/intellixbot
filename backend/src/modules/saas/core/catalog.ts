/** What can be sold and limited. Plans decide who gets it; prices and limits are never defined here. */
export type EntitlementKind = 'MODULE' | 'FEATURE' | 'LIMIT';

export interface EntitlementDefinition {
  key: string;
  kind: EntitlementKind;
  name: string;
  group: 'Tasks' | 'People' | 'Attendance' | 'Platform' | 'Limits';
  /** False = the capability is not built yet. It can be planned for, but is never granted. */
  available: boolean;
  /** LIMIT only: counted per calendar month instead of as a running total. */
  monthly?: boolean;
  unit?: string;
}

const m = (
  key: string,
  name: string,
  group: EntitlementDefinition['group'],
  available = true,
): EntitlementDefinition => ({ key, name, group, kind: 'MODULE', available });
const f = (
  key: string,
  name: string,
  group: EntitlementDefinition['group'],
  available = true,
): EntitlementDefinition => ({ key, name, group, kind: 'FEATURE', available });
const l = (
  key: string,
  name: string,
  unit: string,
  monthly = false,
  available = true,
): EntitlementDefinition => ({ key, name, group: 'Limits', kind: 'LIMIT', available, monthly, unit });

export const ENTITLEMENT_CATALOG: EntitlementDefinition[] = [
  m('tasks', 'Tasks', 'Tasks'),
  m('projects', 'Projects', 'Tasks'),
  m('ideas', 'Ideas', 'Tasks'),
  m('templates', 'Templates', 'Tasks'),
  m('checklists', 'Checklists', 'Tasks'),
  m('approvals', 'Approvals', 'Tasks'),
  m('automation', 'Automations', 'Tasks'),
  m('time_tracking', 'Time Tracking', 'Tasks'),
  m('calendar', 'Calendar', 'Tasks'),
  m('reports', 'Reports', 'Tasks'),
  m('employees', 'Employees', 'People'),
  m('departments', 'Departments', 'People'),
  m('clients', 'Clients', 'People'),
  m('attendance', 'Attendance', 'Attendance'),
  m('leave', 'Leave Management', 'Attendance'),
  m('integrations', 'Integrations', 'Platform'),
  f('custom_fields', 'Custom Fields', 'Tasks'),
  f('location_verification', 'Location Verification', 'Tasks'),
  f('completion_proof', 'Completion Proof', 'Tasks'),
  f('whatsapp_reminders', 'WhatsApp Reminders', 'Tasks'),
  f('advanced_reports', 'Advanced Reports', 'Tasks'),
  f('attendance_corrections', 'Attendance Corrections', 'Attendance', false),
  f('hr_reports', 'HR Reports', 'Attendance', false),
  f('advanced_security', 'Advanced Security', 'Platform'),
  f('fingerprint_devices', 'Fingerprint Devices', 'Attendance', false),
  f('api_access', 'API Access', 'Platform', false),
  f('webhooks', 'Webhooks', 'Platform', false),
  f('white_label', 'White Label', 'Platform', false),
  l('seats', 'Active members', 'members'),
  l('clients_max', 'Client accounts', 'clients'),
  l('projects_max', 'Projects', 'projects'),
  l('automations_max', 'Automations', 'rules'),
  l('custom_fields_max', 'Custom fields', 'fields'),
  l('storage_mb', 'Storage', 'MB'),
  l('whatsapp_messages', 'WhatsApp messages', 'messages', true),
  l('automation_runs', 'Automation executions', 'runs', true),
  l('report_exports', 'Report exports', 'exports', true),
  l('api_requests', 'API requests', 'requests', true, false),
  l('attendance_devices', 'Attendance devices', 'devices', false, false),
];

export const CATALOG_BY_KEY = new Map(ENTITLEMENT_CATALOG.map((e) => [e.key, e]));
export const GRANTABLE_KEYS = ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT' && e.available).map(
  (e) => e.key,
);
export const LIMIT_KEYS = ENTITLEMENT_CATALOG.filter((e) => e.kind === 'LIMIT').map((e) => e.key);
/** Never gated by a plan: customers must always reach billing and their own history. */
export const ALWAYS_ALLOWED_MODULES = ['billing', 'activity'];

export const SUBSCRIPTION_STATUSES = [
  'TRIAL',
  'ACTIVE',
  'PENDING_PAYMENT',
  'PAST_DUE',
  'GRACE_PERIOD',
  'EXPIRED',
  'CANCELLED',
  'SUSPENDED',
  'COMPLIMENTARY',
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export const CYCLE_MONTHS: Record<BillingCycle, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 };

/** The plan terms a customer agreed to. Editing a plan never changes an existing snapshot by itself. */
export interface PlanTerms {
  planCode: string;
  planName: string;
  currency: string;
  pricingModel: 'FIXED' | 'PER_SEAT';
  prices: Record<BillingCycle, number | null>;
  seatPrices: Record<BillingCycle, number | null>;
  includedSeats: number;
  maxSeats: number | null;
  supportLevel: string;
  modules: string[];
  limits: Record<string, number | null>;
}

export function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  d.setUTCDate(
    Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()),
  );
  return d;
}

export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return (JSON.parse(raw) as T) ?? fallback;
  } catch {
    return fallback;
  }
}

export const currentPeriod = (d = new Date()): string => d.toISOString().slice(0, 7);
