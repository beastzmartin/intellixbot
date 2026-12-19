/** What can be sold and limited. Plans decide who gets it; prices and limits are never defined here. */
export type EntitlementKind = 'MODULE' | 'FEATURE' | 'LIMIT';

export interface EntitlementDefinition {
  key: string;
  kind: EntitlementKind;
  name: string;
  group: 'Tasks' | 'People' | 'Attendance' | 'HRMS' | 'Resources' | 'Platform' | 'Limits';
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
  m('hrms', 'HRMS', 'HRMS'),
  f('hrms_directory', 'Employee Directory & Profiles', 'HRMS'),
  f('hrms_org_structure', 'Organization Structure & Chart', 'HRMS'),
  f('hrms_documents', 'Employee Documents & Templates', 'HRMS'),
  f('hrms_custom_fields', 'HR Custom Fields & Categories', 'HRMS'),
  f('hrms_bulk_ops', 'Bulk Employee Import & Export', 'HRMS'),
  f('hrms_confidential', 'Confidential HR & Bank Data', 'HRMS'),
  f('hrms_audit', 'HR Sensitive Access Audit Trail', 'HRMS'),
  f('hrms_leave', 'Advanced Leave Management & Ledgers', 'HRMS'),
  f('hrms_shifts', 'Shift Planning, Rosters, Overtime & Remote Work', 'HRMS'),
  f('hrms_policies', 'Workforce Policy Engine & Acknowledgments', 'HRMS'),
  f('hrms_attendance_sync', 'Attendance Reconciliation & Regularization', 'HRMS'),
  f('hrms_payroll', 'Payroll & Compensation Engine', 'HRMS'),
  f('hrms_expenses', 'Expenses, Advances, Loans & Benefits', 'HRMS'),
  f('hrms_payslips', 'Branded Payslips & Compensation Letters', 'HRMS'),
  f('hrms_recruitment', 'Recruitment, ATS & Careers Portal', 'HRMS'),
  f('hrms_onboarding', 'Employee Onboarding & Probation', 'HRMS'),
  f('hrms_performance', 'Performance Cycles, OKRs & 360 Reviews', 'HRMS'),
  f('hrms_learning', 'Learning, Skills, Certifications & Succession', 'HRMS'),
  f('hrms_assets', 'Company Asset Inventory & Assignments', 'HRMS'),
  f('hrms_helpdesk', 'HR Helpdesk & Confidential Grievances', 'HRMS'),
  f('hrms_offboarding', 'Offboarding, Clearances & Exit Letters', 'HRMS'),
  f('hrms_self_service', 'Employee & Manager Self-Service Portals', 'HRMS'),
  f('hrms_analytics', 'HR Analytics, Custom Reports & Exports', 'HRMS'),
  f('hrms_automation', 'HR Automation Sweeps & Lifecycle Reminders', 'HRMS'),
  m('integrations', 'Integrations', 'Platform'),
  f('custom_fields', 'Custom Fields', 'Tasks'),
  f('location_verification', 'Location Verification', 'Tasks'),
  f('completion_proof', 'Completion Proof', 'Tasks'),
  f('whatsapp_reminders', 'WhatsApp Reminders', 'Tasks'),
  f('advanced_reports', 'Advanced Reports', 'Tasks'),
  f('attendance_policies', 'Attendance Policies & Versioning', 'Attendance', true),
  f('attendance_shifts', 'Shifts & Rosters', 'Attendance', true),
  f('attendance_calendar', 'Attendance Calendar & Matrix', 'Attendance', true),
  f('attendance_manual', 'Manual & Regularized Attendance', 'Attendance', true),
  f('attendance_bulk_import', 'Bulk Operations & Data Imports', 'Attendance', true),
  f('attendance_field', 'Field Workforce & On-Duty', 'Attendance', true),
  f('attendance_corrections', 'Attendance Corrections', 'Attendance', true),
  f('attendance_geofencing', 'GPS & Geofencing', 'Attendance', true),
  f('attendance_qr', 'QR Code Check-In', 'Attendance', true),
  f('attendance_selfie', 'Selfie Verification', 'Attendance', true),
  f('attendance_offline', 'Offline Attendance Sync', 'Attendance', true),
  f('attendance_overtime', 'Overtime & Comp-Off Rules', 'Attendance', true),
  f('attendance_automation', 'Attendance Automations', 'Attendance', true),
  f('hr_reports', 'HR & Attendance Reports', 'Attendance', true),
  f('advanced_security', 'Advanced Security', 'Platform'),
  f('fingerprint_devices', 'Biometric & Attendance Devices', 'Attendance', true),
  m('records', 'Universal Records Database', 'Resources'),
  f('records_types', 'Configurable Record Types', 'Resources'),
  f('records_custom_fields', 'Resource Custom Fields & Field Security', 'Resources'),
  f('records_relationships', 'Typed Record Relationships', 'Resources'),
  f('records_deduplication', 'Duplicate Detection & Record Merge', 'Resources'),
  f('records_task_links', 'Records Linked to Tasks', 'Resources'),
  m('inventory', 'Inventory Master Data', 'Resources'),
  f('inventory_catalog', 'Inventory Catalog & Classifications', 'Resources'),
  f('inventory_categories', 'Hierarchical Inventory Categories', 'Resources'),
  f('inventory_variants', 'Product Variants & Attribute Matrix', 'Resources'),
  f('inventory_uoms', 'Units of Measure & Exact Conversions', 'Resources'),
  f('inventory_identifiers', 'SKU, Barcode & QR Identifiers', 'Resources'),
  f('inventory_locations', 'Hierarchical Warehouses & Locations', 'Resources'),
  f('resource_bulk_import', 'Bulk CSV/XLSX Import', 'Resources'),
  f('resource_bulk_export', 'Sanitized CSV/XLSX Export', 'Resources'),
  // Planned Future Modules & Sub-features (strictly non-activatable in Prompt 01)
  m('assets', 'Assets & Equipment Custody', 'Resources', false),
  m('procurement', 'Suppliers, Purchase Orders & Receipts', 'Resources', false),
  f('inventory_stock_ledger', 'Stock Ledger, Balances & Movements', 'Resources'),
  f('inventory_reservations', 'Stock Reservations', 'Resources'),
  f('inventory_transfers', 'Multi-location Stock Transfers', 'Resources'),
  f('inventory_task_materials', 'Task Materials & Employee Custody', 'Resources'),
  f('inventory_task_requirements', 'Task Material Requirements & Service Kits', 'Resources'),
  f('inventory_batches', 'Batch, Lot & Expiry Tracking', 'Resources', false),
  f('inventory_serials', 'Serial-number Tracking', 'Resources', false),
  f('inventory_stock_counts', 'Stock Counts & Cycle Counting', 'Resources', false),
  f('api_access', 'API Access', 'Platform', false),
  f('webhooks', 'Webhooks', 'Platform', false),
  f('white_label', 'White Label', 'Platform', false),
  l('seats', 'Active members', 'members'),
  l('hrms_employees_max', 'HRMS employee records', 'employees'),
  l('clients_max', 'Client accounts', 'clients'),
  l('projects_max', 'Projects', 'projects'),
  l('custom_fields_max', 'Custom fields', 'fields'),
  l('automations_max', 'Automation rules', 'rules'),
  l('automations_active_max', 'Automation rules switched on', 'rules'),
  l('automation_runs', 'Automation runs', 'runs', true),
  l('automation_actions_max', 'Actions per automation rule', 'actions'),
  l('automation_premium', 'Automation webhooks and integrations (0 = off)', 'rules'),
  l('automation_condition_groups', 'Automation condition groups (0 = off)', 'groups'),
  l('storage_mb', 'Storage', 'MB'),
  l('whatsapp_messages', 'WhatsApp messages', 'messages', true),
  l('platform_email_messages', 'Platform email messages', 'messages', true),
  l('platform_push_messages', 'Platform push notifications', 'messages', true),
  l('report_exports', 'Report exports', 'exports', true),
  l('api_requests', 'API requests', 'requests', true, false),
  l('attendance_devices', 'Attendance devices', 'devices', false, true),
  l('attendance_policies_max', 'Attendance policies', 'policies'),
  l('attendance_shifts_max', 'Shifts & schedules', 'shifts'),
  l('attendance_locations_max', 'Authorized work locations', 'locations'),
  l('attendance_trusted_devices_per_employee_max', 'Trusted devices per employee', 'devices'),
  l('attendance_bulk_records_max', 'Bulk attendance batch records', 'records'),
  l('attendance_import_rows_max', 'Attendance import rows per batch', 'rows'),
  l('records_types_max', 'Universal record types', 'types'),
  l('records_max', 'Universal records', 'records'),
  l('records_custom_fields_max', 'Resource custom fields', 'fields'),
  l('inventory_items_max', 'Inventory catalog items', 'items'),
  l('inventory_variants_max', 'Inventory product variants', 'variants'),
  l('inventory_locations_max', 'Warehouses & resource locations', 'locations'),
  l('resource_import_rows_max', 'Resource bulk import rows per batch', 'rows'),
];

/** Newly introduced Attendance sub-features auto-inherited when base `attendance` is granted unless explicitly revoked or flagged off. */
export const ATTENDANCE_AUTO_INHERITED_FEATURE_KEYS: readonly string[] = [
  'attendance_policies',
  'attendance_shifts',
  'attendance_calendar',
  'attendance_manual',
  'attendance_bulk_import',
  'attendance_field',
];

/** Complete ordered list of catalog keys governed by the Attendance Module & Super Admin console. */
export const ATTENDANCE_GOVERNANCE_FEATURE_KEYS: readonly string[] = [
  'attendance',
  'attendance_policies',
  'attendance_shifts',
  'attendance_calendar',
  'attendance_manual',
  'attendance_bulk_import',
  'attendance_field',
  'attendance_corrections',
  'attendance_geofencing',
  'attendance_qr',
  'attendance_selfie',
  'attendance_offline',
  'attendance_overtime',
  'attendance_automation',
  'hr_reports',
  'fingerprint_devices',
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
