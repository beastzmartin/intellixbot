import { Prisma } from '@prisma/client';

/**
 * Material workflow policy (Master Prompt 03) and the task-completion readiness check.
 * Dependency-free on purpose: the task completion engine calls it with its own transaction,
 * so no module import cycle (Approvals -> Tasks -> Inventory) is created.
 */
type Db = { $queryRaw: <T = unknown>(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) => Prisma.PrismaPromise<T> };

export interface MaterialPolicy {
  /** NONE: submitted requests are approved at once. ALWAYS: every request goes through the approval engine. */
  approvalPolicy: 'NONE' | 'ALWAYS';
  /** AUTO_ON_APPROVAL reserves what is free when approval takes effect; MANUAL leaves it to the storekeeper. */
  reservationPolicy: 'AUTO_ON_APPROVAL' | 'MANUAL';
  /** CUSTODY: issue moves stock into the employee's custody (Model B). DIRECT: issue is consumption (Model A). */
  accountingModel: 'CUSTODY' | 'DIRECT';
  /** NONE / WARN: task completion is never blocked. REQUIRE_RECONCILED: issued materials must be fully accounted for. */
  completionPolicy: 'NONE' | 'WARN' | 'REQUIRE_RECONCILED';
}
export const DEFAULT_MATERIAL_POLICY: MaterialPolicy = {
  approvalPolicy: 'ALWAYS',
  reservationPolicy: 'AUTO_ON_APPROVAL',
  accountingModel: 'CUSTODY',
  completionPolicy: 'WARN',
};

export async function readMaterialPolicy(db: Db, workspaceId: string): Promise<MaterialPolicy> {
  const rows = await db.$queryRaw<Array<{ settings_json: string | null }>>`
    SELECT "settings_json" FROM "workspace_resource_modules" WHERE "workspace_id" = ${workspaceId} AND "module_key" = 'inventory'`;
  let raw: Record<string, unknown> = {};
  try {
    raw = (JSON.parse(rows[0]?.settings_json || '{}')?.materials as Record<string, unknown>) || {};
  } catch {
    raw = {};
  }
  const pick = <K extends keyof MaterialPolicy>(k: K, allowed: string[]): MaterialPolicy[K] =>
    (allowed.includes(String(raw[k])) ? raw[k] : DEFAULT_MATERIAL_POLICY[k]) as MaterialPolicy[K];
  return {
    approvalPolicy: pick('approvalPolicy', ['NONE', 'ALWAYS']),
    reservationPolicy: pick('reservationPolicy', ['AUTO_ON_APPROVAL', 'MANUAL']),
    accountingModel: pick('accountingModel', ['CUSTODY', 'DIRECT']),
    completionPolicy: pick('completionPolicy', ['NONE', 'WARN', 'REQUIRE_RECONCILED']),
  };
}

/**
 * MATERIALS completion blocker. Only applies when inventory and the task-materials feature are on,
 * the workspace chose REQUIRE_RECONCILED, and the task actually has issued, unreconciled material.
 * Ordinary tasks are never affected.
 */
export async function materialCompletionBlocker(db: Db, workspaceId: string, taskId: string) {
  const mods = await db.$queryRaw<Array<{ status: string; enabled_features: string }>>`
    SELECT "status", "enabled_features" FROM "workspace_resource_modules" WHERE "workspace_id" = ${workspaceId} AND "module_key" = 'inventory'`;
  const mod = mods[0];
  if (!mod || mod.status !== 'ACTIVE' || !String(mod.enabled_features || '').includes('inventory_task_materials')) return null;
  const policy = await readMaterialPolicy(db, workspaceId);
  if (policy.completionPolicy !== 'REQUIRE_RECONCILED') return null;
  const rows = await db.$queryRaw<Array<{ n: number; refs: string | null }>>`
    SELECT COUNT(DISTINCT r."id")::int AS n, string_agg(DISTINCT r."reference", ', ') AS refs
    FROM "material_requests" r JOIN "material_request_lines" l ON l."request_id" = r."id"
    WHERE r."workspace_id" = ${workspaceId} AND r."task_id" = ${taskId} AND r."status" NOT IN ('CANCELLED', 'REJECTED')
      AND l."superseded_at" IS NULL
      AND l."issued_quantity" - l."handover_rejected_quantity" - l."consumed_quantity" - l."wasted_quantity" - l."returned_quantity" > 0`;
  const row = rows[0];
  if (!row || row.n === 0) return null;
  return {
    code: 'MATERIALS_NOT_RECONCILED',
    category: 'MATERIALS',
    title: 'Materials Not Reconciled',
    message: `Issued materials on ${row.refs} are not fully accounted for. Record usage, wastage or returns first.`,
    nextAction: 'RECONCILE_MATERIALS',
    metadata: { requestCount: row.n },
  };
}
