import { WorkspaceContext } from './context';
import { planHrmsAndExperience } from './plan-hrms';
import { OrgPlan, planOrg } from './plan-org';
import { planTime, TimePlan } from './plan-time';
import { planWork, WorkPlan } from './plan-work';
import { TableSet } from './tables';

export interface WorkspacePlan {
  tables: TableSet;
  org: OrgPlan;
  time: TimePlan;
  work: WorkPlan;
  extras: Record<string, number>;
}

/**
 * Builds every row for one demo workspace in memory. Pure: no database access, so the same context
 * always yields the same rows (tests rely on this).
 */
export function buildWorkspacePlan(ctx: WorkspaceContext): WorkspacePlan {
  const tables = new TableSet();
  const org = planOrg(ctx, tables);
  const time = planTime(ctx, org, tables);
  const work = planWork(ctx, org, time.leaves, tables);
  const extras = planHrmsAndExperience(ctx, org, time.leaves, work, tables);
  return { tables, org, time, work, extras };
}
