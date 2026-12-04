/**
 * Repo unit 16 — people administration response schemas. Shapes confirmed
 * against an isolated live API (DB *_test) before writing.
 *
 * Kept deliberately narrow: schemas drop invitation token hashes, share
 * tokens (except where the admin explicitly shares a link), provider message
 * ids, raw membership internals and inviter phone numbers.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const RoleRef = z.object({id: str, name: str, key: nstr});
const UserRef = z.object({id: str, displayName: nstr, avatarUrl: nstr});

// ------------------------------------------------------------ people detail (admin view)

/** people-directory.service.ts stateOf() (kept as a plain string in the schema so a new state never breaks parsing). */
export const PERSON_STATES = ['ACTIVE', 'DRAFT', 'PENDING_VERIFICATION', 'ACTIVATION_EXPIRED', 'EXPIRED', 'SUSPENDED', 'ARCHIVED', 'REMOVED'] as const;

export const AdminPersonSchema = z.object({
  kind: z.enum(['MEMBER', 'CLIENT', 'INVITATION']),
  /** Workspace membership id (memberId). */
  id: str,
  /** Account id (userId). */
  userId: nstr,
  name: str,
  avatarUrl: nstr,
  email: nstr,
  phoneNumber: nstr,
  isOwner: z.boolean().optional(),
  accountType: nstr,
  memberType: nstr,
  role: RoleRef.nullable().optional(),
  state: str,
  designation: nstr,
  employeeCode: nstr,
  departmentId: nstr,
  reportingManagerId: nstr,
  employmentType: nstr,
  taskAssignmentEligible: z.boolean().optional(),
  expiresAt: nstr,
  joinedAt: nstr,
  lastActiveAt: nstr,
  pending: z
    .object({invitationId: str, email: nstr, phone: nstr, expiresAt: nstr, deliveryStatus: nstr, deliveryError: nstr})
    .nullable()
    .optional(),
  reportingManager: UserRef.nullable().optional(),
  moduleAccess: z.record(z.boolean()).optional(),
  allowedLoginMethods: z.array(str).nullable().optional(),
  scopedProjectIds: z.array(str).optional(),
  departments: z.array(z.object({id: str, name: str, color: nstr, role: nstr})).optional(),
  projects: z.array(z.object({id: str, name: str, role: nstr, inherited: z.boolean().optional()})).optional(),
  tasks: z.object({total: z.number(), open: z.array(z.object({id: str, title: str, taskKey: nstr})).optional()}).optional(),
  activity: z.array(z.object({id: str, action: str, result: nstr, createdAt: str})).nullable().optional(),
});
export type AdminPerson = z.infer<typeof AdminPersonSchema>;

// ------------------------------------------------------------ member impact

export const MemberImpactSchema = z.object({
  memberId: str,
  userId: str,
  user: z.object({id: str, displayName: nstr}),
  employee: z.object({fullName: nstr, employeeCode: nstr}).nullable().optional(),
  impact: z.object({
    openTasks: z.number(),
    managedProjects: z.number(),
    departmentsManaged: z.number(),
    departmentMemberships: z.number(),
    pendingApprovals: z.number(),
    activeAutomations: z.number(),
    recurringTasks: z.number(),
  }),
});
export type MemberImpact = z.infer<typeof MemberImpactSchema>;

export const BulkMemberResultSchema = z.object({
  affectedCount: z.number(),
  failures: z.array(z.object({memberId: str, message: str})),
});
export type BulkMemberResult = z.infer<typeof BulkMemberResultSchema>;

// ------------------------------------------------------------ provisioning

export const PresetSchema = z.object({
  type: str,
  label: str,
  description: str,
  roleId: nstr,
  roleName: nstr,
  employee: z.boolean(),
  scoped: z.boolean(),
  allowed: z.boolean(),
});
export const PresetsSchema = z.array(PresetSchema);
export type Preset = z.infer<typeof PresetSchema>;

export const IdentityCheckSchema = z.object({
  result: z.enum(['AVAILABLE', 'EXISTING_ACCOUNT', 'ALREADY_MEMBER', 'ALREADY_PENDING']),
  memberId: nstr,
  status: nstr,
});
export type IdentityCheck = z.infer<typeof IdentityCheckSchema>;

/** account-provisioning.service.ts CreateAccountResult. activationUrl is shared only on explicit request. */
export const CreateAccountResultSchema = z.object({
  outcome: z.enum(['ADDED', 'CREATED', 'DRAFT_SAVED', 'EXISTING_USER_INVITED', 'CLIENT_INVITED', 'ALREADY_PROCESSED']),
  memberId: nstr,
  fullName: str,
  activationUrl: nstr,
  delivery: z.object({status: str, channels: nstr, error: nstr}).nullable().optional(),
  warnings: z.array(str),
});
export type CreateAccountResult = z.infer<typeof CreateAccountResultSchema>;

export const BulkAccountsResultSchema = z.object({
  dryRun: z.boolean(),
  total: z.number(),
  ready: z.number().optional(),
  created: z.number().optional(),
  skipped: z.number().optional(),
  failed: z.number().optional(),
  availableSeats: z.number().nullable().optional(),
  rows: z.array(z.object({index: z.number(), fullName: nstr, status: str, message: nstr})),
});
export type BulkAccountsResult = z.infer<typeof BulkAccountsResultSchema>;

// ------------------------------------------------------------ invitations (admin)

/** Bulk / CSV: per-row success, never the share tokens. */
export const BulkInvitationsResultSchema = z.object({
  total: z.number(),
  succeeded: z.number(),
  failed: z.number(),
  results: z.array(z.object({index: z.number(), success: z.boolean(), error: nstr})),
});
export type BulkInvitationsResult = z.infer<typeof BulkInvitationsResultSchema>;

export const AdminInvitationSchema = z.object({
  id: str,
  status: str,
  fullName: nstr,
  invitationType: str,
  expiresAt: str,
  deliveryStatus: nstr,
  deliveryError: nstr,
  resendCount: z.number().optional(),
  role: z.object({id: str, name: str}).nullable().optional(),
  workspaceId: nstr,
  organizationId: nstr,
  designation: nstr,
  personalMessage: nstr,
});
export type AdminInvitation = z.infer<typeof AdminInvitationSchema>;
export const AdminInvitationsSchema = z.array(AdminInvitationSchema);

/** Resend/retry answers {invitation, shareToken, inviteUrl}; only the URL is kept, for an explicit share. */
export const ReissuedInvitationSchema = z.object({
  invitation: z.object({id: str, status: str, expiresAt: str, deliveryStatus: nstr}),
  inviteUrl: nstr,
});

// ------------------------------------------------------------ departments, hierarchy, teams

export const DepartmentStatsSchema = z.object({
  totalDepartments: z.number(),
  activeDepartments: z.number(),
  totalMembers: z.number(),
  unassignedEmployees: z.number(),
});
export type DepartmentStats = z.infer<typeof DepartmentStatsSchema>;

export const DepartmentRowSchema = z.object({id: str, name: str, status: str, managerId: nstr, archivedAt: nstr}).passthrough();

export const DepartmentTasksSchema = z.array(
  z.object({
    id: str,
    title: str,
    taskKey: nstr,
    dueDate: nstr,
    project: z.object({id: str, name: str}).nullable().optional(),
  }).passthrough(),
);

export const DepartmentReportsSchema = z.object({
  summary: z.object({totalTasks: z.number(), pendingTasks: z.number(), completedTasks: z.number(), overdueTasks: z.number(), completionRate: z.number()}),
  priorityBreakdown: z.object({urgent: z.number(), high: z.number(), medium: z.number(), low: z.number()}).optional(),
  memberWorkload: z.array(z.object({user: UserRef.nullable().optional(), total: z.number().optional(), pending: z.number().optional()}).passthrough()).optional(),
});
export type DepartmentReports = z.infer<typeof DepartmentReportsSchema>;

export const DepartmentActivitySchema = z.array(
  z.object({id: str, activityType: str, createdAt: str, actor: UserRef.nullable().optional()}).passthrough(),
);

export const DEPARTMENT_POSITIONS = ['HEAD', 'MANAGER', 'ASSISTANT_MANAGER', 'TEAM_LEAD', 'QUALITY_REVIEWER', 'BACKUP_APPROVER'] as const;

export const DepartmentStructureSchema = z.object({
  id: str,
  name: str,
  status: str,
  parent: z.object({id: str, name: str}).nullable().optional(),
  children: z.array(z.object({id: str, name: str})).optional(),
  roles: z.record(z.array(z.string())),
  members: z.array(z.object({userId: str, displayName: nstr}).passthrough()).optional(),
  canManage: z.boolean(),
});
export type DepartmentStructure = z.infer<typeof DepartmentStructureSchema>;

export const OrgChartSchema = z.object({
  departments: z.array(z.object({id: str, name: str, color: nstr, status: str, parentId: nstr, members: z.number(), roles: z.record(z.array(z.string())).optional()})),
  people: z.array(z.object({id: str, displayName: nstr, avatarUrl: nstr, designation: nstr, departmentId: nstr, managerId: nstr})),
  canManage: z.boolean(),
});
export type OrgChart = z.infer<typeof OrgChartSchema>;

export const ReportingSchema = z.object({
  user: UserRef,
  workspaceRole: nstr,
  designation: nstr,
  primaryDepartment: z.object({id: str, name: str}).nullable().optional(),
  additionalDepartments: z.array(z.object({id: str, name: str})).optional(),
  reportingManager: UserRef.nullable().optional(),
  secondaryManager: UserRef.nullable().optional(),
  teamLead: UserRef.nullable().optional(),
  chain: z.array(UserRef).optional(),
  directReports: z.array(UserRef).optional(),
  canManage: z.boolean(),
});
export type Reporting = z.infer<typeof ReportingSchema>;

export const AckSchema = z.unknown();
