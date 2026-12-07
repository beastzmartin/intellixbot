import {z} from 'zod';

/**
 * Automation Studio module capability matrix (backend `GET /workspaces/:id/automations/module-matrix`,
 * `DomainPackService.moduleMatrix`). Same contract as the web client: the server decides every state; deferred
 * items carry the exact dependency they wait for.
 */
export const MatrixStateEnum = z.enum([
  'AVAILABLE',
  'UNAVAILABLE',
  'NOT_PERMITTED',
  'NOT_REGISTERED',
  'DEFERRED',
]);
export type MatrixState = z.infer<typeof MatrixStateEnum>;

export const MatrixRowSchema = z.object({
  module: z.string(),
  item: z.string(),
  kind: z.enum(['TRIGGER', 'CONDITION', 'ACTION']),
  capabilityId: z.string().nullable(),
  service: z.string(),
  classification: z.string(),
  billingOwner: z.string(),
  state: MatrixStateEnum,
  reasons: z.array(z.string()),
  dependency: z.string().nullable(),
});
export type MatrixRow = z.infer<typeof MatrixRowSchema>;

export const ModuleMatrixSchema = z.object({
  packVersion: z.number(),
  registryRevision: z.string(),
  workspaceId: z.string(),
  rows: z.array(MatrixRowSchema),
});
export type ModuleMatrix = z.infer<typeof ModuleMatrixSchema>;

const MODULE_LABELS: Record<string, string> = {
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

export function matrixStateText(row: MatrixRow): string {
  switch (row.state) {
    case 'AVAILABLE':
      return 'Ready to use';
    case 'UNAVAILABLE':
      return row.reasons.length > 0
        ? `Unavailable: ${row.reasons.map(r => REASON_TEXT[r] ?? r).join(', ')}`
        : 'Unavailable';
    case 'NOT_PERMITTED':
      return 'You do not have the permissions it needs';
    case 'NOT_REGISTERED':
      return 'Not installed on this server';
    case 'DEFERRED':
      return row.dependency != null ? `Not available yet: ${row.dependency}` : 'Not available yet';
  }
}

export function groupModuleMatrix(
  rows: MatrixRow[],
): Array<{module: string; label: string; ready: number; total: number; rows: MatrixRow[]}> {
  const groups = new Map<string, MatrixRow[]>();
  for (const r of rows) {
    const list = groups.get(r.module) ?? [];
    list.push(r);
    groups.set(r.module, list);
  }
  return Array.from(groups.entries()).map(([module, list]) => ({
    module,
    label: MODULE_LABELS[module] ?? module,
    ready: list.filter(r => r.state === 'AVAILABLE').length,
    total: list.length,
    rows: list,
  }));
}
