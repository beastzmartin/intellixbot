import { apiClient } from './client';
import type { LoginMethodKey } from './auth.api';

export type PeopleTab =
  | 'all'
  | 'team'
  | 'employees'
  | 'managers'
  | 'administrators'
  | 'clients'
  | 'collaborators'
  | 'guests'
  | 'invitations'
  | 'activations'
  | 'suspended'
  | 'archived';

export type PersonState =
  | 'DRAFT'
  | 'PENDING_INVITATION'
  | 'PENDING_VERIFICATION'
  | 'ACTIVATION_EXPIRED'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'EXPIRED'
  | 'REMOVED'
  | 'ARCHIVED';

export type AccountType =
  | 'ADMINISTRATOR'
  | 'MANAGER'
  | 'DEPARTMENT_HEAD'
  | 'PROJECT_MANAGER'
  | 'HR_MANAGER'
  | 'EMPLOYEE'
  | 'TEAM_MEMBER'
  | 'VIEWER'
  | 'PROJECT_COLLABORATOR'
  | 'GUEST'
  | 'EXTERNAL_CLIENT'
  | 'CUSTOM';

export type ActivationMethod = 'DIRECT' | 'WHATSAPP' | 'EMAIL' | 'PASSWORD_SETUP' | 'LINK' | 'NONE';

export interface PermissionOverride {
  permissionKey: string;
  effect: 'ALLOW' | 'DENY';
  scope?: string;
}

export interface AccountPreset {
  type: AccountType;
  label: string;
  description: string;
  roleKey: string | null;
  roleId: string | null;
  roleName: string | null;
  employee: boolean;
  scoped: boolean;
  allowed: boolean;
  rolePermissions: Array<{ key: string; scope: string }>;
}

export interface Person {
  kind: 'MEMBER' | 'CLIENT' | 'INVITATION';
  id: string;
  userId?: string | null;
  name: string;
  avatarUrl?: string | null;
  email: string | null;
  phoneNumber: string | null;
  emailVerified?: boolean;
  phoneVerified?: boolean;
  isOwner?: boolean;
  taskAssignmentEligible?: boolean;
  accountType?: AccountType | null;
  memberType: string;
  role?: { id: string; name: string; key: string } | null;
  state: PersonState;
  designation?: string | null;
  employeeCode?: string | null;
  employeeId?: string | null;
  department?: { id: string; name: string; color?: string | null } | null;
  departmentId?: string | null;
  reportingManagerId?: string | null;
  employmentType?: string | null;
  expiresAt?: string | null;
  joinedAt?: string | null;
  lastActiveAt?: string | null;
  deliveryStatus?: string | null;
  deliveryError?: string | null;
  pending?: {
    invitationId: string;
    email: string | null;
    phone: string | null;
    expiresAt: string;
    deliveryStatus: string;
    deliveryError: string | null;
  } | null;
  client?: { id: string; name: string; companyName?: string | null; status: string };
  projects?: Array<{ id: string; name: string; status: string }>;
}

export interface PersonDetail extends Person {
  alternatePhone: string | null;
  joiningDate: string | null;
  reportingManager: { id: string; displayName: string | null } | null;
  moduleAccess: Record<string, boolean>;
  allowedLoginMethods: LoginMethodKey[] | null;
  scopedProjectIds: string[];
  scopedTaskIds: string[];
  departments: Array<{ id: string; name: string; role: string }>;
  planned: { departmentIds: string[]; projectIds: string[] } | null;
  tasks: {
    total: number;
    open: Array<{
      id: string;
      taskKey: string | null;
      title: string;
      dueDate: string | null;
      priority: string;
      status: { name: string; color: string | null } | null;
    }>;
  };
  attendance: Array<Record<string, unknown> & { id: string }> | null;
  activity: Array<{ id: string; action: string; result: string; createdAt: string; userId: string | null }> | null;
}

export type ProjectLink = { id: string; name: string; status: string; role: string; inherited: boolean };

export interface CreateAccountPayload {
  accountType: AccountType;
  fullName: string;
  email?: string;
  phoneNumber?: string;
  alternatePhone?: string;
  avatarUrl?: string;
  employeeCode?: string;
  idempotencyKey?: string;
  roleId?: string;
  allowedLoginMethods?: LoginMethodKey[];
  activationMethod?: ActivationMethod;
  accessExpiresAt?: string;
  moduleAccess?: Record<string, boolean>;
  customPermissions?: PermissionOverride[];
  designation?: string;
  departmentId?: string;
  additionalDepartmentIds?: string[];
  reportingManagerId?: string;
  employmentType?: string;
  joiningDate?: string;
  projectIds?: string[];
  taskIds?: string[];
  managedDepartmentIds?: string[];
  managedProjectIds?: string[];
  reportingUserIds?: string[];
  taskAssignmentEligible?: boolean;
  sendViaWhatsapp?: boolean;
  sendViaEmail?: boolean;
  notifyReportingManager?: boolean;
  personalMessage?: string;
  companyName?: string;
  clientId?: string;
  clientRole?: string;
  clientPermissions?: Record<string, boolean>;
}

export interface CreateAccountResult {
  outcome: 'ADDED' | 'CREATED' | 'DRAFT_SAVED' | 'EXISTING_USER_INVITED' | 'CLIENT_INVITED' | 'ALREADY_PROCESSED';
  memberId: string | null;
  fullName: string;
  activationUrl: string | null;
  delivery: { status: string; channels: string; error: string | null } | null;
  warnings: string[];
}

export type IdentityCheck =
  | { result: 'AVAILABLE' }
  | { result: 'EXISTING_ACCOUNT' }
  | { result: 'ALREADY_MEMBER'; memberId: string; status: string }
  | { result: 'ALREADY_PENDING'; memberId: string | null };

export interface BulkRow {
  fullName: string;
  email?: string;
  phoneNumber?: string;
  accountType?: string;
  department?: string;
  designation?: string;
  employeeCode?: string;
  companyName?: string;
}

export interface BulkResult {
  dryRun: boolean;
  total: number;
  ready: number;
  created: number;
  skipped: number;
  failed: number;
  availableSeats: number | null;
  rows: Array<{
    index: number;
    fullName: string;
    status: 'READY' | 'EXISTING_ACCOUNT' | 'SKIPPED' | 'ERROR' | 'CREATED' | 'FAILED';
    message: string | null;
    activationUrl?: string | null;
  }>;
}

export interface ActivationPreview {
  invitationId: string;
  fullName: string | null;
  workspace: { name: string; logoUrl: string | null } | null;
  role: string;
  inviter: string | null;
  personalMessage: string | null;
  designation: string | null;
  expiresAt: string;
  setupPassword: boolean;
  channels: Array<{ channel: 'WHATSAPP' | 'EMAIL'; masked: string; available: boolean }>;
}

const send = <T>(method: string, path: string, body: object = {}) =>
  apiClient<T>(path, { method, body: JSON.stringify(body) });
const base = (ws: string) => `/workspaces/${ws}/people`;

export const peopleApi = {
  list: (
    ws: string,
    q: { tab?: PeopleTab; search?: string; roleId?: string; departmentId?: string; page?: number; limit?: number },
  ) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    return apiClient<{
      items: Person[];
      total: number;
      page: number;
      limit: number;
      counts: Record<PeopleTab, number>;
    }>(`${base(ws)}?${p}`);
  },
  presets: (ws: string) => apiClient<AccountPreset[]>(`${base(ws)}/presets`),
  checkIdentity: (ws: string, b: { email?: string; phoneNumber?: string }) =>
    send<IdentityCheck>('POST', `${base(ws)}/check-identity`, b),
  createAccount: (ws: string, b: CreateAccountPayload) =>
    send<CreateAccountResult>('POST', `${base(ws)}/accounts`, b),
  bulk: (
    ws: string,
    b: { rows: BulkRow[]; common: Omit<CreateAccountPayload, 'fullName'>; dryRun: boolean; batchKey: string },
  ) => send<BulkResult>('POST', `${base(ws)}/accounts/bulk`, b),
  activateNow: (ws: string, memberId: string) =>
    apiClient<CreateAccountResult>(`${base(ws)}/accounts/${memberId}/activate`, { method: 'POST', body: '{}' }),
  resendActivation: (ws: string, memberId: string) =>
    send<{ activationUrl: string; delivery: { status: string; error: string | null } }>(
      'POST',
      `${base(ws)}/accounts/${memberId}/resend`,
    ),
  updateContact: (ws: string, memberId: string, b: { email?: string; phoneNumber?: string }) =>
    send<unknown>('PATCH', `${base(ws)}/accounts/${memberId}/contact`, b),
  detail: (ws: string, memberId: string) =>
    apiClient<Omit<PersonDetail, 'projects'> & { projects: ProjectLink[] }>(`${base(ws)}/${memberId}`),
  setDepartments: (
    ws: string,
    memberId: string,
    b: { primaryDepartmentId: string | null; departments: Array<{ departmentId: string; role: string }> },
  ) => send<unknown>('PUT', `${base(ws)}/${memberId}/departments`, b),
  setProjects: (ws: string, memberId: string, projects: Array<{ projectId: string; role: string }>) =>
    send<unknown>('PUT', `${base(ws)}/${memberId}/projects`, { projects }),
  updateAccess: (
    ws: string,
    memberId: string,
    b: { accessExpiresAt?: string | null; allowedLoginMethods?: LoginMethodKey[] | null; taskIds?: string[] },
  ) => send<unknown>('PATCH', `${base(ws)}/${memberId}/access`, b),
  requestPasswordReset: (ws: string, memberId: string) =>
    send<{ sent: boolean; message: string }>('POST', `${base(ws)}/${memberId}/password-reset-request`),

  previewActivation: (token: string) => send<ActivationPreview>('POST', '/account-activation/preview', { token }),
};

export type PersonDetailResponse = Awaited<ReturnType<typeof peopleApi.detail>>;
