import type { AudienceSpec } from '@/lib/api/notifications.api';

/** How the audience builder groups recipient types. Keys match the server catalog. */
export const AUDIENCE_GROUPS: Array<{ title: string; types: string[] }> = [
  { title: 'People on the item', types: ['TASK_ASSIGNEE', 'TASK_CREATOR', 'TASK_OWNER', 'TASK_WATCHERS', 'MENTIONED_USERS', 'TARGET_USER'] },
  { title: 'Reviews', types: ['ASSIGNED_APPROVER', 'TASK_VERIFIER'] },
  { title: 'Reporting line', types: ['REPORTING_MANAGER', 'SKIP_LEVEL_MANAGER', 'DIRECT_REPORTS', 'INDIRECT_REPORTS'] },
  { title: 'Teams and departments', types: ['SELECTED_TEAMS', 'TEAM_LEADERS', 'SELECTED_DEPARTMENTS', 'DEPARTMENT_HEADS', 'DEPARTMENT_MANAGER', 'DEPARTMENT_MEMBERS'] },
  { title: 'Projects', types: ['PROJECT_OWNER', 'PROJECT_MANAGER', 'PROJECT_MEMBERS'] },
  { title: 'Workspace', types: ['WORKSPACE_OWNER', 'WORKSPACE_ADMINS', 'ALL_WORKSPACE_MEMBERS', 'SPECIFIC_ROLES', 'PERMISSION_GROUP'] },
  { title: 'Clients', types: ['CLIENT_CONTACTS'] },
];

export function toggleInList(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

/** Drops empty lists and false flags so the saved spec stays minimal. */
export function cleanAudienceSpec(spec: AudienceSpec): AudienceSpec {
  const out: AudienceSpec = {};
  if (spec.teamIds?.length) out.teamIds = Array.from(new Set(spec.teamIds));
  if (spec.departmentIds?.length) out.departmentIds = Array.from(new Set(spec.departmentIds));
  if (spec.includeSubDepartments) out.includeSubDepartments = true;
  if (spec.permissionKeys?.length) out.permissionKeys = Array.from(new Set(spec.permissionKeys));
  if (spec.clientIds?.length) out.clientIds = Array.from(new Set(spec.clientIds));
  const ex = spec.exclude || {};
  const exclude: NonNullable<AudienceSpec['exclude']> = {};
  if (ex.userIds?.length) exclude.userIds = Array.from(new Set(ex.userIds));
  if (ex.roleKeys?.length) exclude.roleKeys = Array.from(new Set(ex.roleKeys));
  if (ex.recipientTypes?.length) exclude.recipientTypes = Array.from(new Set(ex.recipientTypes));
  if (ex.departmentIds?.length) exclude.departmentIds = Array.from(new Set(ex.departmentIds));
  if (ex.teamIds?.length) exclude.teamIds = Array.from(new Set(ex.teamIds));
  if (ex.externalUsers) exclude.externalUsers = true;
  if (Object.keys(exclude).length) out.exclude = exclude;
  return out;
}
