/**
 * Repo unit 16 — pure people-administration rules (no I/O; unit-tested).
 * The server re-checks every action; these rules decide what to offer and
 * how to explain the result.
 */

import type {AdminPerson, MemberImpact, OrgChart} from './schemas';

// ------------------------------------------------------------ member actions

export interface AdminGrants {
  edit: boolean;
  departments: boolean;
  role: boolean;
  suspend: boolean;
  deactivate: boolean;
  remove: boolean;
  impact: boolean;
  moduleAccess: boolean;
  resendActivation: boolean;
  editPending: boolean;
  hierarchy: boolean;
}

export type MemberAction =
  | 'changeRole'
  | 'suspend'
  | 'reactivate'
  | 'deactivate'
  | 'remove'
  | 'departments'
  | 'projects'
  | 'access'
  | 'moduleAccess'
  | 'reporting'
  | 'passwordReset'
  | 'activateNow'
  | 'resendActivation'
  | 'editContact';

/** people-directory.service.ts stateOf(): accounts that have not activated yet. */
const PENDING_STATES = new Set(['DRAFT', 'PENDING_VERIFICATION', 'ACTIVATION_EXPIRED']);

/**
 * Offered actions for one member. The owner and the signed-in person are
 * never offered status changes (the server refuses them too); pending
 * accounts get activation actions instead of status changes.
 */
export function memberActions(p: AdminPerson, g: AdminGrants, selfUserId: string | null): MemberAction[] {
  if (p.kind !== 'MEMBER') {
    return [];
  }
  const isSelf = selfUserId != null && p.userId === selfUserId;
  const owner = p.isOwner === true;
  const out: MemberAction[] = [];
  const pending = PENDING_STATES.has(p.state);
  if (pending) {
    if (g.resendActivation && p.pending != null) {
      out.push('resendActivation');
    }
    if (g.editPending && p.pending != null) {
      out.push('editContact');
    }
    if (g.edit && p.state !== 'ACTIVATION_EXPIRED') {
      out.push('activateNow');
    }
    if (g.remove && !owner && !isSelf) {
      out.push('remove');
    }
    return out;
  }
  if (g.role && !owner && !isSelf) {
    out.push('changeRole');
  }
  if (g.departments) {
    out.push('departments');
  }
  if (g.edit) {
    out.push('projects', 'access');
  }
  if (g.moduleAccess && !owner) {
    out.push('moduleAccess');
  }
  if (g.hierarchy && p.userId != null) {
    out.push('reporting');
  }
  if (g.edit && p.state === 'ACTIVE' && !isSelf) {
    out.push('passwordReset');
  }
  if (!owner && !isSelf) {
    if (g.suspend && p.state === 'ACTIVE') {
      out.push('suspend');
    }
    if (g.suspend && (p.state === 'SUSPENDED' || p.state === 'ARCHIVED')) {
      out.push('reactivate');
    }
    if (g.deactivate && (p.state === 'ACTIVE' || p.state === 'SUSPENDED' || p.state === 'EXPIRED')) {
      out.push('deactivate');
    }
    if (g.remove) {
      out.push('remove');
    }
  }
  return out;
}

/** Actions that change someone's access and so need the impact preview first. */
export const NEEDS_IMPACT: ReadonlySet<MemberAction> = new Set(['suspend', 'deactivate', 'remove']);

export const STATE_LABELS: Readonly<Record<string, string>> = {
  ACTIVE: 'Active',
  DRAFT: 'Draft (not sent)',
  PENDING_VERIFICATION: 'Waiting for activation',
  ACTIVATION_EXPIRED: 'Activation link expired',
  EXPIRED: 'Access expired',
  SUSPENDED: 'Suspended',
  ARCHIVED: 'Deactivated',
  REMOVED: 'Removed',
  // Invitation rows share the list
  PENDING: 'Invited',
  SENT: 'Invited',
  DELIVERED: 'Invited',
  FAILED: 'Delivery failed',
  REVOKED: 'Revoked',
  ACCEPTED: 'Accepted',
};

export const stateLabel = (s: string): string => STATE_LABELS[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');

// ------------------------------------------------------------ impact

/** The preview must describe the member the person is acting on. */
export function impactMatches(impact: MemberImpact, person: AdminPerson): boolean {
  return impact.memberId === person.id && (person.userId == null || impact.userId === person.userId);
}

export function impactLines(impact: MemberImpact): string[] {
  const i = impact.impact;
  const lines: Array<[number, string, string]> = [
    [i.openTasks, 'open task', 'open tasks'],
    [i.managedProjects, 'project they own', 'projects they own'],
    [i.departmentsManaged, 'department they manage', 'departments they manage'],
    [i.departmentMemberships, 'department membership', 'department memberships'],
    [i.pendingApprovals, 'pending approval', 'pending approvals'],
    [i.activeAutomations, 'active automation they created', 'active automations they created'],
    [i.recurringTasks, 'recurring task', 'recurring tasks'],
  ];
  return lines.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
}

/** Work that should move to someone else before deactivation or removal. */
export const needsHandover = (impact: MemberImpact): boolean => impact.impact.openTasks > 0 || impact.impact.managedProjects > 0;

export function actionVerb(action: 'suspend' | 'deactivate' | 'remove'): {title: string; button: string; effect: string} {
  switch (action) {
    case 'suspend':
      return {title: 'Suspend', button: 'Suspend', effect: 'They can’t open this workspace until reactivated. Nothing is reassigned.'};
    case 'deactivate':
      return {title: 'Deactivate', button: 'Deactivate', effect: 'They lose access and their seat is freed. You can reactivate them later.'};
    case 'remove':
      return {title: 'Remove', button: 'Remove from workspace', effect: 'They leave this workspace. Their account stays; their history remains.'};
  }
}

// ------------------------------------------------------------ bulk entry and CSV

export interface EntryRow {
  line: number;
  fullName: string;
  email?: string;
  phoneNumber?: string;
  error: string | null;
}

export const MAX_BULK_ROWS = 100;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+[1-9]\d{7,14}$/;

function classify(line: number, name: string, contact: string): EntryRow {
  const fullName = name.trim();
  const c = contact.trim().replace(/[\s()-]/g, '');
  const row: EntryRow = {line, fullName, error: null};
  if (EMAIL_RE.test(contact.trim())) {
    row.email = contact.trim().toLowerCase();
  } else if (PHONE_RE.test(c)) {
    row.phoneNumber = c;
  } else {
    row.error = contact.trim() === '' ? 'Add an email or a mobile number with country code (+…).' : 'Not an email or an international mobile number (+…).';
  }
  if (fullName.length < 2) {
    row.error = 'Add a name.';
  }
  return row;
}

/** "Name, email-or-phone" per line. Duplicated contacts are flagged on the later line. */
export function parseBulkEntry(text: string): {rows: EntryRow[]; tooMany: boolean} {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l !== '');
  const rows = lines.slice(0, MAX_BULK_ROWS).map((l, i) => {
    const idx = l.lastIndexOf(',');
    return idx < 0 ? classify(i + 1, l, '') : classify(i + 1, l.slice(0, idx), l.slice(idx + 1));
  });
  flagDuplicates(rows);
  return {rows, tooMany: lines.length > MAX_BULK_ROWS};
}

function flagDuplicates(rows: EntryRow[]): void {
  const seen = new Set<string>();
  for (const r of rows) {
    const key = r.email ?? r.phoneNumber;
    if (key == null) {
      continue;
    }
    if (seen.has(key)) {
      r.error = r.error ?? 'This contact appears earlier in the list.';
    }
    seen.add(key);
  }
}

/**
 * Mirrors the server's CSV reader (invitations.service.ts importCsvInvitations):
 * a header row naming at least `name` and `email` or `phone`, comma-separated,
 * no quoted fields. Returns a preview; the server still validates on import.
 */
export function parseCsv(csv: string): {ok: true; rows: EntryRow[]; tooMany: boolean} | {ok: false; message: string} {
  const lines = csv.split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length < 2) {
    return {ok: false, message: 'The file needs a header row and at least one person.'};
  }
  if (lines.some(l => l.includes('"'))) {
    return {ok: false, message: 'Quoted fields aren’t supported. Remove quotes and commas inside values.'};
  }
  const headers = (lines[0] ?? '').split(',').map(h => h.trim().toLowerCase());
  const col = (name: string): number => headers.findIndex(h => h === name || h.includes(name));
  const nameCol = col('name');
  const emailCol = col('email');
  const phoneCol = col('phone');
  if (nameCol < 0 || (emailCol < 0 && phoneCol < 0)) {
    return {ok: false, message: 'The header must include a name column and an email or phone column.'};
  }
  const body = lines.slice(1);
  const rows = body.slice(0, MAX_BULK_ROWS).map((l, i) => {
    const cells = l.split(',').map(c => c.trim());
    const email = emailCol >= 0 ? cells[emailCol] ?? '' : '';
    const phone = phoneCol >= 0 ? cells[phoneCol] ?? '' : '';
    return classify(i + 2, cells[nameCol] ?? '', email !== '' ? email : phone);
  });
  flagDuplicates(rows);
  return {ok: true, rows, tooMany: body.length > MAX_BULK_ROWS};
}

/** Rebuilds a clean CSV from validated rows only (what is actually sent). */
export function toCsv(rows: ReadonlyArray<EntryRow>): string {
  const clean = (v: string): string => v.replace(/[,\r\n]/g, ' ').trim();
  return ['name,email,phone', ...rows.filter(r => r.error == null).map(r => `${clean(r.fullName)},${r.email ?? ''},${r.phoneNumber ?? ''}`)].join('\n');
}

// ------------------------------------------------------------ org chart

export interface OrgNode {
  id: string;
  kind: 'department' | 'person' | 'unassigned';
  label: string;
  detail: string | null;
  children: OrgNode[];
}

/**
 * Department tree (parentId) with each department's people under it, people
 * with no department under "No department". Cycles or unknown parents are
 * treated as roots so nothing disappears.
 */
export function buildOrgTree(chart: OrgChart): OrgNode[] {
  const people = (deptId: string | null): OrgNode[] =>
    chart.people
      .filter(p => (p.departmentId ?? null) === deptId)
      .sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? ''))
      .map(p => ({id: `p:${p.id}`, kind: 'person' as const, label: p.displayName ?? 'Member', detail: p.designation ?? null, children: []}));
  const ids = new Set(chart.departments.map(d => d.id));
  const childrenOf = new Map<string | null, typeof chart.departments>();
  for (const d of chart.departments) {
    const parent = d.parentId != null && ids.has(d.parentId) && d.parentId !== d.id ? d.parentId : null;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), d]);
  }
  const visited = new Set<string>();
  const build = (parent: string | null): OrgNode[] =>
    (childrenOf.get(parent) ?? [])
      .filter(d => !visited.has(d.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(d => {
        visited.add(d.id);
        return {
          id: `d:${d.id}`,
          kind: 'department' as const,
          label: d.name,
          detail: `${d.members} member${d.members === 1 ? '' : 's'}${d.status !== 'ACTIVE' ? ` · ${d.status.toLowerCase()}` : ''}`,
          children: [...build(d.id), ...people(d.id)],
        };
      });
  const roots = build(null);
  // Departments caught in a parent cycle never reach a root; show them at the top level.
  for (const d of chart.departments) {
    if (!visited.has(d.id)) {
      visited.add(d.id);
      roots.push({id: `d:${d.id}`, kind: 'department', label: d.name, detail: `${d.members} members`, children: people(d.id)});
    }
  }
  const unassigned = people(null);
  if (unassigned.length > 0) {
    roots.push({id: 'unassigned', kind: 'unassigned', label: 'No department', detail: `${unassigned.length} people`, children: unassigned});
  }
  return roots;
}

export interface VisibleOrgRow {
  node: OrgNode;
  depth: number;
  expanded: boolean;
}

/** Rows to render for the collapsible tree. */
export function visibleRows(roots: ReadonlyArray<OrgNode>, expanded: ReadonlySet<string>): VisibleOrgRow[] {
  const out: VisibleOrgRow[] = [];
  const walk = (nodes: ReadonlyArray<OrgNode>, depth: number): void => {
    for (const n of nodes) {
      const isOpen = expanded.has(n.id);
      out.push({node: n, depth, expanded: isOpen});
      if (isOpen) {
        walk(n.children, depth + 1);
      }
    }
  };
  walk(roots, 0);
  return out;
}

/** Accessible alternative: one row per person with department and manager spelled out. */
export function flatOrgList(chart: OrgChart): Array<{id: string; name: string; detail: string}> {
  const dept = new Map(chart.departments.map(d => [d.id, d.name]));
  const name = new Map(chart.people.map(p => [p.id, p.displayName ?? 'Member']));
  return chart.people
    .map(p => ({
      id: p.id,
      name: p.displayName ?? 'Member',
      detail: [p.designation, p.departmentId != null ? dept.get(p.departmentId) ?? null : 'No department', p.managerId != null ? `reports to ${name.get(p.managerId) ?? 'someone outside this view'}` : null]
        .filter((v): v is string => v != null && v !== '')
        .join(' · '),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ------------------------------------------------------------ errors

export function peopleError(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'MEMBER_NOT_ACTIVE':
      return detail ?? 'Only an active member can be changed this way.';
    case 'CANNOT_REACTIVATE':
      return detail ?? 'This member can’t be reactivated.';
    case 'CANNOT_SUSPEND_OWNER':
    case 'CANNOT_DEACTIVATE_OWNER':
    case 'LAST_OWNER_REMOVAL_DENIED':
    case 'OWNER_ROLE_PROTECTED':
    case 'OWNER_MODULE_ACCESS_PROTECTED':
      return 'The workspace owner can’t be changed this way.';
    case 'SUBSCRIPTION_SEAT_LIMIT_REACHED':
      return 'This workspace has no free seats.';
    case 'ACCESS_EXPIRED':
      return 'This member’s access has expired. Extend it first.';
    case 'ACCOUNT_ALREADY_MEMBER':
    case 'ALREADY_MEMBER':
      return 'This person is already a member.';
    case 'PERMISSION_DENIED':
      return 'You no longer have permission to do this.';
    case 'DELEGATION_CEILING_EXCEEDED':
      return 'You can’t grant a role with more access than your own.';
    case 'INVALID_MANAGER':
      return 'That person can’t manage this department (they must be an active member).';
    case 'INVITATION_NOT_REVOCABLE':
      return detail ?? 'This invitation can no longer be revoked.';
    case 'INVITATION_RATE_LIMIT_EXCEEDED':
      return 'Too many invitations sent. Wait a moment and try again.';
    default:
      return detail ?? 'Something went wrong. Try again.';
  }
}
