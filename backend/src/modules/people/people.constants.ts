import { SystemRoleKey } from '../rbac/constants/permissions.constant';

export const ACCOUNT_TYPES = [
  'ADMINISTRATOR',
  'MANAGER',
  'DEPARTMENT_HEAD',
  'PROJECT_MANAGER',
  'HR_MANAGER',
  'EMPLOYEE',
  'TEAM_MEMBER',
  'VIEWER',
  'PROJECT_COLLABORATOR',
  'GUEST',
  'EXTERNAL_CLIENT',
  'CUSTOM',
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export interface AccountPreset {
  type: AccountType;
  label: string;
  description: string;
  /** Default workspace role; null when the caller must choose (CUSTOM) or none applies (clients). */
  roleKey: SystemRoleKey | null;
  memberType: string;
  invitationType: string;
  /** Receives an employee profile and appears in internal modules. */
  employee: boolean;
  /** Access limited to explicitly selected projects/tasks. */
  scoped: boolean;
  departmentRole: 'HEAD' | 'MANAGER' | 'MEMBER';
  projectRole: string;
}

const p = (
  type: AccountType,
  label: string,
  description: string,
  roleKey: SystemRoleKey | null,
  memberType: string,
  invitationType: string,
  extra: Partial<AccountPreset> = {},
): AccountPreset => ({
  type,
  label,
  description,
  roleKey,
  memberType,
  invitationType,
  employee: true,
  scoped: false,
  departmentRole: 'MEMBER',
  projectRole: 'MEMBER',
  ...extra,
});

export const ACCOUNT_PRESETS: Record<AccountType, AccountPreset> = {
  ADMINISTRATOR: p(
    'ADMINISTRATOR',
    'Administrator',
    'Runs the workspace: people, projects, settings.',
    SystemRoleKey.ADMIN,
    'ADMIN',
    'ADMIN',
  ),
  MANAGER: p(
    'MANAGER',
    'Manager',
    'Leads people and approves their work.',
    SystemRoleKey.MANAGER,
    'MANAGER',
    'MANAGER',
    { departmentRole: 'MANAGER' },
  ),
  DEPARTMENT_HEAD: p(
    'DEPARTMENT_HEAD',
    'Department Head',
    'Owns one or more departments.',
    SystemRoleKey.DEPARTMENT_HEAD,
    'MANAGER',
    'MANAGER',
    { departmentRole: 'HEAD' },
  ),
  PROJECT_MANAGER: p(
    'PROJECT_MANAGER',
    'Project Manager',
    'Delivers selected projects.',
    SystemRoleKey.PROJECT_MANAGER,
    'MANAGER',
    'MANAGER',
    { projectRole: 'MANAGER' },
  ),
  HR_MANAGER: p(
    'HR_MANAGER',
    'HR Manager',
    'Attendance, leave, and employees. No task administration.',
    SystemRoleKey.HR_MANAGER,
    'EMPLOYEE',
    'EMPLOYEE',
  ),
  EMPLOYEE: p(
    'EMPLOYEE',
    'Employee',
    'Works on assigned tasks and records attendance.',
    SystemRoleKey.MEMBER,
    'EMPLOYEE',
    'EMPLOYEE',
  ),
  TEAM_MEMBER: p(
    'TEAM_MEMBER',
    'Team Member',
    'Collaborates on tasks and projects.',
    SystemRoleKey.MEMBER,
    'EMPLOYEE',
    'EMPLOYEE',
  ),
  VIEWER: p(
    'VIEWER',
    'Viewer',
    'Reads permitted records. Cannot change anything.',
    SystemRoleKey.VIEWER,
    'VIEWER',
    'EMPLOYEE',
    { employee: false, projectRole: 'VIEWER' },
  ),
  PROJECT_COLLABORATOR: p(
    'PROJECT_COLLABORATOR',
    'Project Collaborator',
    'Freelancer or contractor on selected projects.',
    SystemRoleKey.PROJECT_COLLABORATOR,
    'PROJECT_COLLABORATOR',
    'PROJECT_COLLABORATOR',
    { employee: false, scoped: true },
  ),
  GUEST: p(
    'GUEST',
    'Guest',
    'Temporary, restricted access to shared items.',
    SystemRoleKey.GUEST,
    'GUEST',
    'GUEST',
    { employee: false, scoped: true, projectRole: 'VIEWER' },
  ),
  EXTERNAL_CLIENT: p(
    'EXTERNAL_CLIENT',
    'External Client',
    'Client portal only. Never an employee.',
    null,
    'EXTERNAL_CLIENT',
    'EXTERNAL_CLIENT',
    { employee: false, scoped: true },
  ),
  CUSTOM: p(
    'CUSTOM',
    'Custom Role',
    'Uses a role you defined for this workspace.',
    null,
    'EMPLOYEE',
    'EMPLOYEE',
  ),
};

/** Permission families a restricted account may ever be granted individually. */
export const SCOPED_ACCOUNT_PERMISSIONS =
  /^(project\.read|project\.view_reports|task\.(read|create|update|complete|reopen)|task_list\.read|folder\.read|checklist\.(complete|submit_proof)|comment\.(create|read)|attachment\.(create|read)|time_tracking\.(create|read)|calendar\.view|notifications\.view|dashboard\.view)$/;

/** Configuration applied when a person accepts or activates. Stored on the invitation. */
export interface AccessConfig {
  accountType: AccountType;
  allowedLoginMethods?: string[] | null;
  managedDepartmentIds?: string[];
  managedProjectIds?: string[];
  reportingUserIds?: string[];
  alternatePhone?: string | null;
  avatarUrl?: string | null;
  employeeCode?: string | null;
}

export const ACTIVATION_METHODS = ['DIRECT', 'WHATSAPP', 'EMAIL', 'PASSWORD_SETUP', 'LINK', 'NONE'] as const;

export const memberTypeForRole = (
  roleKey: string | null | undefined,
  isSystemRole = true,
): string | null => {
  const normalized = (roleKey || '').trim().toUpperCase();
  const mapped: Record<string, string> = {
    OWNER: 'OWNER',
    ADMIN: 'ADMIN',
    MANAGER: 'MANAGER',
    DEPARTMENT_HEAD: 'MANAGER',
    PROJECT_MANAGER: 'MANAGER',
    REPORTING_MANAGER: 'MANAGER',
    HR_ADMIN: 'EMPLOYEE',
    HR_MANAGER: 'EMPLOYEE',
    HR_EXECUTIVE: 'EMPLOYEE',
    PAYROLL_MANAGER: 'EMPLOYEE',
    MEMBER: 'EMPLOYEE',
    VIEWER: 'VIEWER',
    GUEST: 'GUEST',
    PROJECT_COLLABORATOR: 'PROJECT_COLLABORATOR',
    CLIENT: 'CLIENT',
    EXTERNAL_CLIENT: 'EXTERNAL_CLIENT',
    CLIENT_EXTERNAL: 'CLIENT_EXTERNAL',
  };
  if (mapped[normalized]) return mapped[normalized];
  return isSystemRole ? null : 'EMPLOYEE';
};
