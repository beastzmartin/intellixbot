import { PermissionKey, SystemRoleKey } from './permissions.constant';

/**
 * Team access: which workspace sections people below Administrator may open, and whether they see every
 * public project or only their own. It sits on top of roles — a section that is off removes the role's
 * permission, a section that is on gives it — and individual permission overrides still win.
 */
export type TeamAccessTier = 'team' | 'leads';
export type ProjectVisibilityMode = 'ASSIGNED' | 'WORKSPACE';

export interface TeamAccessSection {
  key: string;
  label: string;
  description: string;
  /** Permissions that open the section */
  grants: PermissionKey[];
  /** Further permissions that disappear together with the section */
  controls?: PermissionKey[];
}

export const TEAM_ACCESS_SECTIONS: TeamAccessSection[] = [
  {
    key: 'people',
    label: 'Members & Roles',
    description: 'People directory, member profiles and roles',
    grants: [PermissionKey.EMPLOYEES_VIEW],
  },
  {
    key: 'departments',
    label: 'Departments',
    description: 'Department list, members and department tasks',
    grants: [PermissionKey.DEPARTMENT_VIEW],
    controls: [PermissionKey.DEPARTMENT_VIEW_REPORTS],
  },
  {
    key: 'workload',
    label: 'Workload',
    description: 'Who is free, busy or overloaded',
    grants: [PermissionKey.WORKLOAD_VIEW, PermissionKey.WORKLOAD_READ],
  },
  {
    key: 'reports',
    label: 'Reports',
    description: 'Workspace and project reports and analytics',
    grants: [PermissionKey.REPORTS_VIEW, PermissionKey.REPORT_READ, PermissionKey.ANALYTICS_READ],
    controls: [
      PermissionKey.PROJECT_VIEW_REPORTS,
      PermissionKey.DEPARTMENT_VIEW_REPORTS,
      PermissionKey.REPORT_MANAGE,
      PermissionKey.REPORTS_CREATE,
      PermissionKey.REPORTS_EXPORT,
      PermissionKey.REPORTS_VIEW_EMPLOYEE,
      PermissionKey.REPORTS_SHARE,
      PermissionKey.REPORTS_MANAGE_TEMPLATES,
      PermissionKey.REPORTS_VIEW_AUDIT,
    ],
  },
  {
    key: 'my_reports',
    label: 'My reports',
    description: 'Reports about their own tasks and time, and reports shared with them',
    grants: [PermissionKey.REPORTS_VIEW_OWN],
  },
  {
    key: 'activity',
    label: 'Activity',
    description: 'Workspace and project activity history',
    grants: [PermissionKey.ACTIVITY_VIEW],
  },
  {
    key: 'automations',
    label: 'Automations',
    description: 'Automation rules and their run history',
    grants: [PermissionKey.AUTOMATION_READ, PermissionKey.AUTOMATION_HISTORY],
    controls: [
      PermissionKey.AUTOMATION_CREATE,
      PermissionKey.AUTOMATION_EDIT,
      PermissionKey.AUTOMATION_TEST,
      PermissionKey.AUTOMATION_ACTIVATE,
      PermissionKey.AUTOMATION_DELETE,
    ],
  },
  {
    key: 'archive',
    label: 'Archive',
    description: 'Archived tasks',
    grants: [PermissionKey.ARCHIVE_VIEW],
  },
  {
    key: 'trash',
    label: 'Trash',
    description: 'Deleted tasks',
    grants: [PermissionKey.TRASH_VIEW],
  },
  {
    key: 'workspaces',
    label: 'Workspaces',
    description: 'Workspace management page',
    grants: [PermissionKey.WORKSPACES_VIEW],
  },
];

export interface TeamAccessPolicy {
  sections: Record<string, Record<TeamAccessTier, boolean>>;
  projects: Record<TeamAccessTier, ProjectVisibilityMode>;
}

const LEAD_DEFAULTS = new Set(['people', 'departments', 'workload', 'reports', 'my_reports']);
const TEAM_DEFAULTS = new Set(['my_reports']);

export function defaultTeamAccessPolicy(): TeamAccessPolicy {
  return {
    sections: Object.fromEntries(
      TEAM_ACCESS_SECTIONS.map((s) => [s.key, { team: TEAM_DEFAULTS.has(s.key), leads: LEAD_DEFAULTS.has(s.key) }]),
    ),
    projects: { team: 'ASSIGNED', leads: 'ASSIGNED' },
  };
}

/** Reads the stored policy; anything missing or malformed falls back to the closed default. */
export function parseTeamAccessPolicy(accessPolicy?: string | null): TeamAccessPolicy {
  const policy = defaultTeamAccessPolicy();
  try {
    const stored = JSON.parse(accessPolicy || '{}')?.teamAccess;
    for (const { key } of TEAM_ACCESS_SECTIONS) {
      for (const tier of ['team', 'leads'] as const) {
        const v = stored?.sections?.[key]?.[tier];
        if (typeof v === 'boolean') policy.sections[key][tier] = v;
      }
    }
    for (const tier of ['team', 'leads'] as const) {
      if (stored?.projects?.[tier] === 'WORKSPACE') policy.projects[tier] = 'WORKSPACE';
    }
  } catch {
    // Closed default
  }
  return policy;
}

const LEAD_ROLES: string[] = [
  SystemRoleKey.MANAGER,
  SystemRoleKey.DEPARTMENT_HEAD,
  SystemRoleKey.PROJECT_MANAGER,
  SystemRoleKey.HR_MANAGER,
  SystemRoleKey.HR_ADMIN,
  SystemRoleKey.HR_EXECUTIVE,
  SystemRoleKey.PAYROLL_MANAGER,
  SystemRoleKey.REPORTING_MANAGER,
];
const FULL_ROLES: string[] = [SystemRoleKey.OWNER, SystemRoleKey.ADMIN];
const OUTSIDE_ROLES: string[] = [
  SystemRoleKey.GUEST,
  SystemRoleKey.PROJECT_COLLABORATOR,
  'CLIENT',
  'EXTERNAL_CLIENT',
  'CLIENT_EXTERNAL',
];

export function isFullAccessRole(roleKey?: string | null): boolean {
  return FULL_ROLES.includes(roleKey || '');
}

/** The tier used for project visibility. Custom roles count as team. */
export function projectTierFor(roleKey?: string | null): TeamAccessTier {
  return LEAD_ROLES.includes(roleKey || '') ? 'leads' : 'team';
}

/**
 * What the policy says about one permission for one role: true (give), false (take away), or undefined
 * when it has no opinion and the role decides. Custom roles list their permissions one by one, so an
 * administrator has already made the choice there.
 */
export function teamAccessDecision(
  policy: TeamAccessPolicy,
  role: { key?: string | null; isSystemRole?: boolean | null } | null | undefined,
  memberType: string | null | undefined,
  permission: string,
): boolean | undefined {
  const sections = SECTIONS_BY_PERMISSION.get(permission);
  if (!sections || !role?.key || role.isSystemRole === false || isFullAccessRole(role.key)) return undefined;
  if (!(role.key in SystemRoleKey)) return undefined;
  const outside = OUTSIDE_ROLES.includes(role.key) || OUTSIDE_ROLES.includes(memberType || '');
  if (outside) return false;
  const tier = projectTierFor(role.key);
  if (sections.some((s) => !policy.sections[s.key][tier])) return false;
  // Lead roles already differ on these sections, so "on" leaves the choice to the role
  if (tier === 'leads' && sections.every((x) => LEAD_DEFAULTS.has(x.key))) return undefined;
  // Opening a section adds only what it needs to be viewed
  return sections.some((s) => s.grants.includes(permission as PermissionKey)) ? true : undefined;
}

const SECTIONS_BY_PERMISSION = new Map<string, TeamAccessSection[]>();
for (const section of TEAM_ACCESS_SECTIONS) {
  for (const p of [...section.grants, ...(section.controls || [])]) {
    SECTIONS_BY_PERMISSION.set(p, [...(SECTIONS_BY_PERMISSION.get(p) || []), section]);
  }
}

export const SECTION_PERMISSIONS = Array.from(SECTIONS_BY_PERMISSION.keys());

/** HRMS keys the MEMBER system role carried before DEC-337 (employee self-service inside HRMS). */
export const MEMBER_RETIRED_HRMS_PERMISSIONS: PermissionKey[] = [
  PermissionKey.HRMS_VIEW,
  PermissionKey.HRMS_DIRECTORY_VIEW,
  PermissionKey.HRMS_ORG_VIEW,
  PermissionKey.HRMS_DOCUMENTS_VIEW,
  PermissionKey.HRMS_LEAVE_VIEW,
  PermissionKey.HRMS_LEAVE_APPLY,
  PermissionKey.HRMS_SHIFTS_VIEW,
  PermissionKey.HRMS_WORKFORCE_REQUEST_APPLY,
  PermissionKey.HRMS_POLICIES_VIEW,
  PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
  PermissionKey.HRMS_EXPENSES_APPLY,
  PermissionKey.HRMS_ONBOARDING_VIEW,
  PermissionKey.HRMS_PERFORMANCE_VIEW,
  PermissionKey.HRMS_LEARNING_VIEW,
  PermissionKey.HRMS_ASSETS_VIEW,
  PermissionKey.HRMS_HELPDESK_SUBMIT,
  PermissionKey.HRMS_GRIEVANCES_SUBMIT,
  PermissionKey.HRMS_OFFBOARDING_VIEW,
];

/** Permissions older versions gave these system roles and that the seed now takes back. */
export const RETIRED_ROLE_PERMISSIONS: Partial<Record<SystemRoleKey, PermissionKey[]>> = {
  [SystemRoleKey.MEMBER]: [
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.WORKLOAD_READ,
    PermissionKey.WORKLOAD_VIEW,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORTS_VIEW,
    // DEC-337: plain members never see HRMS. Taken back from existing workspaces' MEMBER role on boot.
    ...MEMBER_RETIRED_HRMS_PERMISSIONS,
  ],
  [SystemRoleKey.VIEWER]: [PermissionKey.DEPARTMENT_VIEW, PermissionKey.PROJECT_VIEW_REPORTS],
};
