/**
 * Repo unit 16 — people administration bindings (verified in openapi.json).
 *
 * Id discipline (the server mixes both, so every function names its id):
 *   memberId — workspace membership id (PersonRow.id): members/*, people/{memberId}/*, people/accounts/{memberId}/*
 *   userId   — account id (PersonRow.userId): members/{userId}/reporting, departments/{d}/members/{userId}
 *   teamMemberId — TeamMember row id: teams/{t}/members/{teamMemberId}
 *
 * Every administrative and credential write is online only (scopedWrite →
 * no outbox). After a change the caller re-reads the person and, if the
 * change was to the signed-in account's own access, revalidates the scope.
 */

import type {ApiResult} from '../../api/client';
import type {Schemas} from '../../api/generated';
import {DepartmentMembersSchema} from '../../api/responses';
import {scopedRead, scopedWrite, type ScopedWriteResult} from '../../api/scoped';
import {apiPaths} from '../../config/api';
import type {ConfirmedScope} from '../workspaces/types';

import {
  AckSchema,
  AdminInvitationSchema,
  AdminInvitationsSchema,
  AdminPersonSchema,
  BulkAccountsResultSchema,
  BulkInvitationsResultSchema,
  BulkMemberResultSchema,
  CreateAccountResultSchema,
  DepartmentActivitySchema,
  DepartmentReportsSchema,
  DepartmentRowSchema,
  DepartmentStatsSchema,
  DepartmentStructureSchema,
  DepartmentTasksSchema,
  IdentityCheckSchema,
  MemberImpactSchema,
  OrgChartSchema,
  PresetsSchema,
  ReissuedInvitationSchema,
  ReportingSchema,
} from './schemas';

type W = ConfirmedScope;

/**
 * The OpenAPI generator renders `string | null` DTO fields (declared as
 * `type: object` by Swagger) as Record<string, never>. The server's
 * class-validator rules accept a string or null there; this is the single,
 * documented place where request bodies bypass that generator artefact.
 */
function dto<T>(body: unknown): T {
  return body as T;
}
const read = scopedRead;
const write = <T>(scope: W, path: string, schema: Parameters<typeof scopedWrite<T>>[2], method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): Promise<ScopedWriteResult<T>> =>
  scopedWrite(scope, path, schema, {method, ...(body !== undefined ? {body} : {})});

// ------------------------------------------------------------ people (memberId)

export const loadAdminPerson = (s: W, memberId: string, signal: AbortSignal) => read(s, apiPaths.workspacePerson(s.workspaceId, memberId), AdminPersonSchema, {signal});
export const loadPresets = (s: W, signal: AbortSignal) => read(s, apiPaths.peoplePresets(s.workspaceId), PresetsSchema, {signal});

export const checkIdentity = (s: W, contact: {email?: string; phoneNumber?: string}) => {
  const body: Schemas['CheckIdentityDto'] = contact;
  return write(s, apiPaths.peopleCheckIdentity(s.workspaceId), IdentityCheckSchema, 'POST', body);
};

export interface NewAccountInput {
  accountType: Schemas['CreateAccountDto']['accountType'];
  fullName: string;
  email?: string | undefined;
  phoneNumber?: string | undefined;
  roleId?: string | undefined;
  designation?: string | undefined;
  departmentId?: string | undefined;
  /** How the person receives the link. LINK = nothing is sent; the admin shares it. */
  activationMethod: 'WHATSAPP' | 'EMAIL' | 'LINK';
  personalMessage?: string | undefined;
  idempotencyKey: string;
}

export const createAccount = (s: W, input: NewAccountInput) => {
  const body: Schemas['CreateAccountDto'] = {
    accountType: input.accountType,
    fullName: input.fullName.trim(),
    activationMethod: input.activationMethod,
    sendViaWhatsapp: input.activationMethod === 'WHATSAPP',
    sendViaEmail: input.activationMethod === 'EMAIL',
    idempotencyKey: input.idempotencyKey,
    ...(input.email != null && input.email !== '' ? {email: input.email.trim()} : {}),
    ...(input.phoneNumber != null && input.phoneNumber !== '' ? {phoneNumber: input.phoneNumber} : {}),
    ...(input.roleId != null ? {roleId: input.roleId} : {}),
    ...(input.designation != null && input.designation.trim() !== '' ? {designation: input.designation.trim()} : {}),
    ...(input.departmentId != null ? {departmentId: input.departmentId} : {}),
    ...(input.personalMessage != null && input.personalMessage.trim() !== '' ? {personalMessage: input.personalMessage.trim()} : {}),
  };
  return write(s, apiPaths.peopleAccounts(s.workspaceId), CreateAccountResultSchema, 'POST', body);
};

export const bulkAccounts = (s: W, rows: ReadonlyArray<{fullName: string; email?: string; phoneNumber?: string}>, accountType: string, dryRun: boolean, batchKey: string) => {
  const body = dto<Schemas['BulkAccountsDto']>({rows: rows.map(r => ({fullName: r.fullName, ...(r.email ? {email: r.email} : {}), ...(r.phoneNumber ? {phoneNumber: r.phoneNumber} : {})})), common: {accountType}, dryRun, batchKey});
  return write(s, apiPaths.peopleAccountsBulk(s.workspaceId), BulkAccountsResultSchema, 'POST', body);
};

export const activatePendingNow = (s: W, memberId: string) => write(s, apiPaths.peopleAccountAction(s.workspaceId, memberId, 'activate'), CreateAccountResultSchema, 'POST');
export const resendActivation = (s: W, memberId: string, via: 'WHATSAPP' | 'EMAIL' | 'LINK') => {
  const body: Schemas['ResendActivationDto'] = {sendViaWhatsapp: via === 'WHATSAPP', sendViaEmail: via === 'EMAIL'};
  return write(s, apiPaths.peopleAccountAction(s.workspaceId, memberId, 'resend'), CreateAccountResultSchema, 'POST', body);
};
export const updatePendingContact = (s: W, memberId: string, contact: {email?: string; phoneNumber?: string}) => {
  const body: Schemas['UpdatePendingContactDto'] = contact;
  return write(s, apiPaths.peopleAccountContact(s.workspaceId, memberId), AckSchema, 'PATCH', body);
};
export const setMemberDepartments = (s: W, memberId: string, primaryDepartmentId: string | null, departments: ReadonlyArray<{departmentId: string; role: 'HEAD' | 'MANAGER' | 'MEMBER'}>) => {
  const body = dto<Schemas['SetMemberDepartmentsDto']>({primaryDepartmentId, departments: [...departments]});
  return write(s, apiPaths.personSub(s.workspaceId, memberId, 'departments'), AdminPersonSchema, 'PUT', body);
};
export const setMemberProjects = (s: W, memberId: string, projects: ReadonlyArray<{projectId: string; role: 'MANAGER' | 'TEAM_LEAD' | 'MEMBER' | 'VIEWER'}>) => {
  const body = dto<Schemas['SetMemberProjectsDto']>({projects: [...projects]});
  return write(s, apiPaths.personSub(s.workspaceId, memberId, 'projects'), AdminPersonSchema, 'PUT', body);
};
export const updateMemberAccess = (s: W, memberId: string, patch: {allowedLoginMethods?: string[]; accessExpiresAt?: string | null}) => {
  const body = dto<Schemas['UpdateMemberAccessDto']>(patch);
  return write(s, apiPaths.personSub(s.workspaceId, memberId, 'access'), AdminPersonSchema, 'PATCH', body);
};
export const requestPasswordReset = (s: W, memberId: string) => write(s, apiPaths.personSub(s.workspaceId, memberId, 'password-reset-request'), AckSchema, 'POST');

// ------------------------------------------------------------ members (memberId)

export const loadImpact = (s: W, memberId: string, signal: AbortSignal) => read(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'impact'), MemberImpactSchema, {signal});
export const changeRole = (s: W, memberId: string, roleId: string) => {
  const body: Schemas['UpdateMemberRoleDto'] = {roleId};
  return write(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'role'), AckSchema, 'PATCH', body);
};
export const suspendMember = (s: W, memberId: string) => write(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'suspend'), AckSchema, 'POST');
export const reactivateMember = (s: W, memberId: string) => write(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'reactivate'), AckSchema, 'POST');
export const deactivateMember = (s: W, memberId: string, opts: {reassignTasksToUserId?: string; reason?: string}) => {
  const body: Schemas['RemoveOrDeactivateMemberDto'] = opts;
  return write(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'deactivate'), AckSchema, 'POST', body);
};
export const removeMember = (s: W, memberId: string, opts: {reassignTasksToUserId?: string; reason?: string}) => {
  const body: Schemas['RemoveOrDeactivateMemberDto'] = opts;
  return write(s, apiPaths.workspaceMember(s.workspaceId, memberId), AckSchema, 'DELETE', body);
};
export const updateMemberProfile = (s: W, memberId: string, patch: {designation?: string | null; employeeCode?: string; taskAssignmentEligible?: boolean}) => {
  const body = dto<Schemas['UpdateMemberProfileDto']>(patch);
  return write(s, apiPaths.workspaceMember(s.workspaceId, memberId), AckSchema, 'PATCH', body);
};
export const setModuleAccess = (s: W, memberId: string, moduleAccess: Record<string, boolean>) => {
  const body = dto<Schemas['UpdateMemberModuleAccessDto']>({moduleAccess});
  return write(s, apiPaths.workspaceMemberSub(s.workspaceId, memberId, 'module-access'), AckSchema, 'PUT', body);
};
export const bulkMemberAction = (s: W, memberIds: ReadonlyArray<string>, action: 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'CHANGE_ROLE', roleId?: string) => {
  const body: Schemas['BulkMemberActionDto'] = {memberIds: [...memberIds], action, ...(roleId != null ? {roleId} : {})};
  return write(s, apiPaths.workspaceMembersBulk(s.workspaceId), BulkMemberResultSchema, 'POST', body);
};

// ------------------------------------------------------------ hierarchy (userId)

export const loadOrgChart = (s: W, signal: AbortSignal) => read(s, apiPaths.workspaceOrgChart(s.workspaceId), OrgChartSchema, {signal});
export const loadReporting = (s: W, userId: string, signal: AbortSignal) => read(s, apiPaths.workspaceMemberReporting(s.workspaceId, userId), ReportingSchema, {signal});
export const saveReporting = (s: W, userId: string, patch: {reportingManagerId?: string | null; designation?: string | null}) => {
  const body = dto<Schemas['MemberReportingDto']>(patch);
  return write(s, apiPaths.workspaceMemberReporting(s.workspaceId, userId), AckSchema, 'PUT', body);
};

// ------------------------------------------------------------ invitations (admin)

export const loadAdminInvitations = (s: W, signal: AbortSignal) => read(s, apiPaths.workspaceInvitations(s.workspaceId), AdminInvitationsSchema, {signal, query: {status: 'ALL'}});
export const updateInvitation = (s: W, invitationId: string, patch: {fullName?: string; roleId?: string; designation?: string | null; personalMessage?: string}) => {
  const body = dto<Schemas['UpdateInvitationDto']>(patch);
  return write(s, apiPaths.invitation(invitationId), AdminInvitationSchema, 'PATCH', body);
};
export const extendInvitation = (s: W, invitationId: string, extendDays: number) => {
  const body: Schemas['ExtendInvitationDto'] = {extendDays};
  return write(s, apiPaths.invitationAction(invitationId, 'extend'), AdminInvitationSchema, 'POST', body);
};
export const retryInvitation = (s: W, invitationId: string) => write(s, apiPaths.invitationAction(invitationId, 'retry'), ReissuedInvitationSchema, 'POST');
export const bulkInvite = (s: W, rows: ReadonlyArray<{fullName: string; email?: string; phoneNumber?: string}>, roleId: string | null, deliver: boolean) => {
  const body: Schemas['BulkCreateInvitationsDto'] = {
    invitations: rows.map(r => ({
      fullName: r.fullName,
      invitationType: 'EMPLOYEE' as const,
      assignDirectlyIfExisting: false,
      ...(roleId != null ? {roleId} : {}),
      ...(r.email ? {recipientEmail: r.email, sendViaEmail: deliver} : {}),
      ...(r.phoneNumber ? {recipientPhoneNumber: r.phoneNumber, sendViaWhatsapp: deliver} : {}),
    })),
  };
  return write(s, apiPaths.workspaceInvitationsBulk(s.workspaceId), BulkInvitationsResultSchema, 'POST', body);
};
export const importInvitationsCsv = (s: W, csvContent: string, defaultRoleId: string | null, deliver: boolean) => {
  const body: Schemas['CsvImportInvitationsDto'] = {csvContent, sendViaWhatsapp: deliver, sendViaEmail: deliver, ...(defaultRoleId != null ? {defaultRoleId} : {})};
  return write(s, apiPaths.workspaceInvitationsCsv(s.workspaceId), BulkInvitationsResultSchema, 'POST', body);
};
export const loadOrganizationInvitations = (s: W, signal: AbortSignal): Promise<ApiResult<ReadonlyArray<import('./schemas').AdminInvitation>> | null> =>
  s.organizationId == null ? Promise.resolve(null) : read(s, apiPaths.organizationInvitations(s.organizationId), AdminInvitationsSchema, {signal, query: {status: 'ALL'}});
export const createOrganizationInvitation = (s: W, input: {fullName: string; email?: string; phoneNumber?: string; deliver: boolean}) => {
  const body: Schemas['CreateInvitationDto'] = {
    fullName: input.fullName,
    invitationType: 'EMPLOYEE',
    assignDirectlyIfExisting: false,
    ...(input.email ? {recipientEmail: input.email, sendViaEmail: input.deliver} : {}),
    ...(input.phoneNumber ? {recipientPhoneNumber: input.phoneNumber, sendViaWhatsapp: input.deliver} : {}),
  };
  return s.organizationId == null ? Promise.resolve(null) : write(s, apiPaths.organizationInvitations(s.organizationId), AckSchema, 'POST', body);
};

// ------------------------------------------------------------ departments (userId for members)

export const loadDepartmentStats = (s: W, signal: AbortSignal) => read(s, apiPaths.workspaceDepartmentStats(s.workspaceId), DepartmentStatsSchema, {signal});
export const archiveDepartment = (s: W, departmentId: string, archive: boolean) => write(s, apiPaths.departmentAction(departmentId, archive ? 'archive' : 'restore'), DepartmentRowSchema, 'POST');
export const assignDepartmentManager = (s: W, departmentId: string, managerUserId: string | null, role: 'HEAD' | 'MANAGER') => {
  const body = dto<Schemas['AssignDepartmentManagerDto']>({managerId: managerUserId, departmentRole: role});
  return write(s, apiPaths.departmentAction(departmentId, 'manager'), AckSchema, 'POST', body);
};
export const removeDepartmentMember = (s: W, departmentId: string, userId: string) => write(s, apiPaths.departmentMember(departmentId, userId), AckSchema, 'DELETE');
export const setDepartmentMemberRole = (s: W, departmentId: string, userId: string, departmentRole: 'HEAD' | 'MANAGER' | 'MEMBER') => {
  const body: Schemas['UpdateDepartmentMemberRoleDto'] = {departmentRole};
  return write(s, apiPaths.departmentMemberRole(departmentId, userId), AckSchema, 'PATCH', body);
};
export const loadDepartmentMembers = (s: W, departmentId: string, signal: AbortSignal) => read(s, apiPaths.departmentMembers(departmentId), DepartmentMembersSchema, {signal});
export const loadDepartmentTasks = (s: W, departmentId: string, signal: AbortSignal) => read(s, apiPaths.departmentRead(departmentId, 'tasks'), DepartmentTasksSchema, {signal});
export const loadDepartmentReports = (s: W, departmentId: string, signal: AbortSignal) => read(s, apiPaths.departmentRead(departmentId, 'reports'), DepartmentReportsSchema, {signal});
export const loadDepartmentActivity = (s: W, departmentId: string, signal: AbortSignal) => read(s, apiPaths.departmentRead(departmentId, 'activity'), DepartmentActivitySchema, {signal});
export const loadDepartmentStructure = (s: W, departmentId: string, signal: AbortSignal) => read(s, apiPaths.departmentRead(departmentId, 'structure'), DepartmentStructureSchema, {signal});
export const saveDepartmentStructure = (s: W, departmentId: string, roles: Record<string, string[]>) => {
  const body = dto<Schemas['DepartmentStructureDto']>({roles});
  return write(s, apiPaths.departmentRead(departmentId, 'structure'), AckSchema, 'PUT', body);
};

// ------------------------------------------------------------ teams (organization; teamMemberId)

export const archiveTeam = (s: W, teamId: string, archive: boolean) => write(s, apiPaths.teamAction(teamId, archive ? 'archive' : 'restore'), AckSchema, 'POST');
export const addTeamMember = (s: W, teamId: string, userId: string, role: 'LEADER' | 'MEMBER') => {
  const body: Schemas['AddTeamMemberDto'] = {userId, role};
  return write(s, apiPaths.teamMembers(teamId), AckSchema, 'POST', body);
};
export const removeTeamMember = (s: W, teamId: string, teamMemberId: string) => write(s, apiPaths.teamMember(teamId, teamMemberId), AckSchema, 'DELETE');
export const setTeamMemberRole = (s: W, teamId: string, teamMemberId: string, role: 'LEADER' | 'MEMBER') =>
  write(s, apiPaths.teamMemberRole(teamId, teamMemberId), AckSchema, 'PATCH', {role});
