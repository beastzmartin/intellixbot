/**
 * Automation Studio module capability matrix (Part 5), as served by
 * GET /workspaces/{ws}/automations/module-matrix. The server decides every state; this file only groups and labels.
 */
export type MatrixState = 'AVAILABLE' | 'UNAVAILABLE' | 'NOT_PERMITTED' | 'NOT_REGISTERED' | 'DEFERRED';

export interface MatrixRow {
  module: string;
  item: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  capabilityId: string | null;
  service: string;
  classification: string;
  billingOwner: string;
  state: MatrixState;
  reasons: string[];
  dependency: string | null;
}

export interface ModuleMatrix {
  packVersion: number;
  registryRevision: string;
  workspaceId: string;
  rows: MatrixRow[];
}

export const MODULE_LABELS: Record<string, string> = {
  tasks: 'Tasks',
  projects: 'Projects',
  departments: 'Departments & teams',
  attendance: 'Attendance',
  hrms: 'HRMS',
  approvals: 'Approvals',
  reports: 'Reports',
  location: 'Location',
  workspace: 'Workspace',
  billing: 'Billing',
};

const REASON_TEXT: Record<string, string> = {
  NOT_IMPLEMENTED: 'not built yet',
  BILLING_CONTRACT_MISSING: 'needs an approved billing contract',
  INTEGRATION_RESOLVER_MISSING: 'integration not installed',
  INTEGRATION_NOT_CONNECTED: 'turned off for this workspace',
  MODULE_NOT_ENTITLED: 'not in your plan',
  FEATURE_NOT_ENTITLED: 'feature not in your plan',
  WORKSPACE_READ_ONLY: 'workspace is read-only',
  ENGINE_NOT_ACTIVE: 'engine not active',
};

/** One line a person can read: what the state means, using the server's reasons and dependency verbatim. */
export function stateText(row: MatrixRow): string {
  switch (row.state) {
    case 'AVAILABLE':
      return 'Ready to use';
    case 'UNAVAILABLE':
      return row.reasons.length ? `Unavailable: ${row.reasons.map((r) => REASON_TEXT[r] || r).join(', ')}` : 'Unavailable';
    case 'NOT_PERMITTED':
      return 'You do not have the permissions it needs';
    case 'NOT_REGISTERED':
      return 'Not installed on this server';
    case 'DEFERRED':
      return row.dependency ? `Not available yet: ${row.dependency}` : 'Not available yet';
  }
}

export function stateTone(state: MatrixState): 'success' | 'warning' | 'neutral' {
  return state === 'AVAILABLE' ? 'success' : state === 'UNAVAILABLE' || state === 'NOT_PERMITTED' ? 'warning' : 'neutral';
}

/** Rows grouped by module in the server's order, with ready / total counts. */
export function groupMatrix(rows: MatrixRow[]): Array<{ module: string; label: string; ready: number; total: number; rows: MatrixRow[] }> {
  const order: string[] = [];
  const groups: Record<string, MatrixRow[]> = {};
  for (const r of rows) {
    if (!groups[r.module]) {
      groups[r.module] = [];
      order.push(r.module);
    }
    groups[r.module].push(r);
  }
  return order.map((module) => ({ module, list: groups[module] })).map(({ module, list }) => ({
    module,
    label: MODULE_LABELS[module] || module,
    ready: list.filter((r: MatrixRow) => r.state === 'AVAILABLE').length,
    total: list.length,
    rows: list,
  }));
}
