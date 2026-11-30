/** Framework-free helpers for the People & Accounts screens, so they can be unit tested. */

export const STATE_META: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' | 'default' }
> = {
  DRAFT: { label: 'Draft', variant: 'secondary' },
  PENDING_INVITATION: { label: 'Pending invitation', variant: 'warning' },
  PENDING_VERIFICATION: { label: 'Pending verification', variant: 'warning' },
  ACTIVATION_EXPIRED: { label: 'Activation expired', variant: 'destructive' },
  ACTIVE: { label: 'Active', variant: 'success' },
  SUSPENDED: { label: 'Suspended', variant: 'destructive' },
  EXPIRED: { label: 'Expired', variant: 'destructive' },
  REMOVED: { label: 'Removed', variant: 'secondary' },
  ARCHIVED: { label: 'Archived', variant: 'secondary' },
};

export const isPending = (state: string) => ['DRAFT', 'PENDING_VERIFICATION', 'ACTIVATION_EXPIRED'].includes(state);

/** What really happened to a message. Never claims delivery that the provider did not report. */
export function deliveryText(status?: string | null, error?: string | null): string {
  const s = (status || '').toUpperCase();
  if (s === 'SENT' || s === 'SUBMITTED' || s === 'ACCEPTED') return 'Accepted by the provider for delivery';
  if (s === 'DELIVERED') return 'Delivered';
  if (s === 'READ') return 'Read';
  if (s === 'UNKNOWN') return 'Sent, but the provider gave no confirmation';
  if (s === 'CONFIGURATION_ERROR' || s === 'PROVIDER_CONFIGURATION_REQUIRED' || s === 'NOT_CONFIGURED')
    return error || 'Not sent: this channel is not configured';
  if (s === 'FAILED' || s === 'REJECTED') return error || 'Not delivered';
  return error || 'Not sent automatically. Share the link yourself';
}

// ---------------------------------------------------------------- Permission matrix

export const MATRIX_ACTIONS = ['View', 'Create', 'Edit', 'Assign', 'Approve', 'Export', 'Manage', 'Delete'] as const;
export type MatrixAction = (typeof MATRIX_ACTIONS)[number];

export const SCOPE_LABELS: Record<string, string> = {
  OWN: 'Own records',
  ASSIGNED: 'Assigned',
  TEAM: 'Team',
  DEPARTMENT: 'Department',
  SELECTED_PROJECTS: 'Selected projects',
  ALL: 'Workspace-wide',
  NO_ACCESS: 'No access',
};

const ACTION_OF: Array<[RegExp, MatrixAction]> = [
  [/^(assign|assign_tasks|manage_members|manage_managers|manage_roles|manage_clients|members\.manage)$/, 'Assign'],
  [/^(approve|reject|decide|request_client_approval|review)/, 'Approve'],
  [/^export/, 'Export'],
  [/^(delete|archive|remove|deactivate|suspend|revoke)/, 'Delete'],
  [/^(manage|configure|transfer|restore|reset)/, 'Manage'],
  [/^(create|invite|submit|import|add|upload)/, 'Create'],
  [/^(read|view|view_reports|list)/, 'View'],
];

export function splitPermission(key: string): { module: string; action: MatrixAction } {
  const parts = key.split('.');
  const verb = parts[parts.length - 1];
  const module = parts.slice(0, -1).join('.');
  const action = ACTION_OF.find(([re]) => re.test(verb))?.[1] || 'Edit';
  return { module: module || key, action };
}

const MODULE_LABELS: Record<string, string> = {
  'workspace.members': 'Members',
  'workspace.roles': 'Roles',
  'workspace.settings': 'Settings',
  hr: 'HR',
};

export function moduleLabel(module: string): string {
  return (
    MODULE_LABELS[module] ||
    module
      .split(/[._]/)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  );
}

export interface MatrixRow {
  module: string;
  label: string;
  cells: Partial<Record<MatrixAction, string[]>>;
}

export function buildMatrix(keys: string[]): MatrixRow[] {
  const rows = new Map<string, MatrixRow>();
  for (const key of keys) {
    if (key.startsWith('organization.')) continue;
    const { module, action } = splitPermission(key);
    const row = rows.get(module) || { module, label: moduleLabel(module), cells: {} };
    (row.cells[action] ||= []).push(key);
    rows.set(module, row);
  }
  return Array.from(rows.values()).sort((a, b) => a.label.localeCompare(b.label));
}

export interface Override {
  permissionKey: string;
  effect: 'ALLOW' | 'DENY';
  scope?: string;
}

/** '' = follows the role, 'MIXED' = its permissions differ, otherwise a scope or NO_ACCESS. */
export function cellValue(keys: string[], overrides: Override[]): string {
  const values = keys.map((k) => {
    const o = overrides.find((x) => x.permissionKey === k);
    return !o ? '' : o.effect === 'DENY' ? 'NO_ACCESS' : o.scope || 'ALL';
  });
  return values.every((v) => v === values[0]) ? values[0] : 'MIXED';
}

export function setCell(keys: string[], value: string, overrides: Override[]): Override[] {
  const rest = overrides.filter((o) => !keys.includes(o.permissionKey));
  if (!value || value === 'MIXED') return rest;
  return [
    ...rest,
    ...keys.map((permissionKey) =>
      value === 'NO_ACCESS'
        ? { permissionKey, effect: 'DENY' as const, scope: 'NO_ACCESS' }
        : { permissionKey, effect: 'ALLOW' as const, scope: value },
    ),
  ];
}

/** What the role alone gives for a cell. */
export function roleValue(keys: string[], role: Array<{ key: string; scope: string }>): string {
  const scopes = keys.map((k) => role.find((r) => r.key === k)?.scope || 'NO_ACCESS');
  const granted = scopes.filter((s) => s !== 'NO_ACCESS');
  if (!granted.length) return 'No access';
  if (granted.length < scopes.length || new Set(granted).size > 1) return 'Partial';
  return SCOPE_LABELS[granted[0]] || granted[0];
}

// ---------------------------------------------------------------- CSV import

export const BULK_FIELDS = [
  { key: 'fullName', label: 'Full name', required: true, match: /^(full ?name|name|employee name)$/ },
  { key: 'email', label: 'Email', match: /^(e-?mail|email address)$/ },
  { key: 'phoneNumber', label: 'WhatsApp number', match: /^(whats ?app|phone|mobile|contact)( ?(number|no\.?))?$/ },
  { key: 'accountType', label: 'Account type', match: /^(account ?type|type)$/ },
  { key: 'department', label: 'Department', match: /^(department|dept)$/ },
  { key: 'designation', label: 'Designation', match: /^(designation|title|job title|position)$/ },
  { key: 'employeeCode', label: 'Employee ID', match: /^(employee ?(id|code)|emp ?(id|code))$/ },
  { key: 'companyName', label: 'Company', match: /^(company|company ?name|organi[sz]ation)$/ },
] as const;
export type BulkField = (typeof BULK_FIELDS)[number]['key'];

/** RFC 4180: quoted fields, escaped quotes, embedded commas and line breaks. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0];
  const sep = !first.includes(',') && first.includes(';') ? ';' : !first.includes(',') && first.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (c === sep) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((x) => x));
}

export function autoMap(headers: string[]): Partial<Record<BulkField, number>> {
  const out: Partial<Record<BulkField, number>> = {};
  headers.forEach((h, i) => {
    const t = h.toLowerCase().replace(/[_*]/g, ' ').replace(/\s+/g, ' ').trim();
    const f = BULK_FIELDS.find((x) => x.match.test(t));
    if (f && out[f.key] === undefined) out[f.key] = i;
  });
  return out;
}

export function applyMapping(rows: string[][], map: Partial<Record<BulkField, number>>) {
  return rows.map((r) => {
    const out: Record<string, string> = { fullName: '' };
    for (const f of BULK_FIELDS) {
      const i = map[f.key];
      if (i !== undefined && r[i]) out[f.key] = r[i];
    }
    return out as { fullName: string } & Partial<Record<BulkField, string>>;
  });
}

/** Quotes as needed and defuses cells a spreadsheet would run as a formula. */
export function toCsv(rows: Array<Array<string | number | null | undefined>>): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          let s = v === null || v === undefined ? '' : String(v);
          if (/^[=+\-@\t\r]/.test(s) && !/^\+\d[\d ]*$/.test(s)) s = `'${s}`;
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n');
}

export const CSV_TEMPLATE = toCsv([
  BULK_FIELDS.map((f) => f.label),
  ['Asha Example', 'asha@example.com', '', 'Employee', '', 'Designer', '', ''],
]);
