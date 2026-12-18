import { isLocalRuntime } from '../../config/runtime-mode';
import { PermissionKey } from '../rbac/constants/permissions.constant';

export enum LoginMethod {
  PASSWORD = 'PASSWORD',
  WHATSAPP_OTP = 'WHATSAPP_OTP',
  EMAIL_OTP = 'EMAIL_OTP',
  GOOGLE = 'GOOGLE',
}

export const LOGIN_METHODS = Object.values(LoginMethod);

export enum ChallengePurpose {
  LOGIN = 'LOGIN',
  REGISTER = 'REGISTER',
  PASSWORD_RESET = 'PASSWORD_RESET',
  VERIFY_IDENTIFIER = 'VERIFY_IDENTIFIER',
  STEP_UP = 'STEP_UP',
  ACTIVATION = 'ACTIVATION',
}

export type ChallengeChannel = 'WHATSAPP' | 'EMAIL';

export enum TicketType {
  MFA_LOGIN = 'MFA_LOGIN',
  PASSWORD_RESET = 'PASSWORD_RESET',
  REGISTRATION = 'REGISTRATION',
  OAUTH_STATE = 'OAUTH_STATE',
  OAUTH_EXCHANGE = 'OAUTH_EXCHANGE',
  OAUTH_NATIVE_NONCE = 'OAUTH_NATIVE_NONCE',
  IDENTIFIER_CONFLICT = 'IDENTIFIER_CONFLICT',
  PHONE_VERIFY_GATE = 'PHONE_VERIFY_GATE',
  OAUTH_LINK_CHALLENGE = 'OAUTH_LINK_CHALLENGE',
}

export enum SecurityEventType {
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  LOGIN_FAILED = 'LOGIN_FAILED',
  LOGOUT = 'LOGOUT',
  NEW_DEVICE_LOGIN = 'NEW_DEVICE_LOGIN',
  ACCOUNT_CREATED = 'ACCOUNT_CREATED',
  PASSWORD_CREATED = 'PASSWORD_CREATED',
  PASSWORD_CHANGED = 'PASSWORD_CHANGED',
  PASSWORD_REMOVED = 'PASSWORD_REMOVED',
  PASSWORD_RESET = 'PASSWORD_RESET',
  EMAIL_ADDED = 'EMAIL_ADDED',
  EMAIL_CHANGED = 'EMAIL_CHANGED',
  EMAIL_REMOVED = 'EMAIL_REMOVED',
  PHONE_ADDED = 'PHONE_ADDED',
  PHONE_CHANGED = 'PHONE_CHANGED',
  PHONE_REMOVED = 'PHONE_REMOVED',
  IDENTIFIER_MOVED_AWAY = 'IDENTIFIER_MOVED_AWAY',
  LOGIN_METHOD_ENABLED = 'LOGIN_METHOD_ENABLED',
  LOGIN_METHOD_DISABLED = 'LOGIN_METHOD_DISABLED',
  GOOGLE_CONNECTED = 'GOOGLE_CONNECTED',
  GOOGLE_DISCONNECTED = 'GOOGLE_DISCONNECTED',
  PHONE_GATE_VERIFIED = 'PHONE_GATE_VERIFIED',
  REGISTRATION_PHONE_VERIFIED = 'REGISTRATION_PHONE_VERIFIED',
  SUSPICIOUS_LOGIN_BLOCKED = 'SUSPICIOUS_LOGIN_BLOCKED',
  MFA_ENABLED = 'MFA_ENABLED',
  MFA_DISABLED = 'MFA_DISABLED',
  MFA_FAILED = 'MFA_FAILED',
  RECOVERY_CODE_USED = 'RECOVERY_CODE_USED',
  RECOVERY_CODES_REGENERATED = 'RECOVERY_CODES_REGENERATED',
  SESSION_REVOKED = 'SESSION_REVOKED',
  ALL_SESSIONS_REVOKED = 'ALL_SESSIONS_REVOKED',
  REFRESH_TOKEN_REUSE = 'REFRESH_TOKEN_REUSE',
  INVITATION_ACCEPTED = 'INVITATION_ACCEPTED',
  /** A platform administrator signed in as this user ("log in as"). */
  SUPPORT_SIGN_IN = 'SUPPORT_SIGN_IN',
  SUPPORT_SIGN_IN_ENDED = 'SUPPORT_SIGN_IN_ENDED',
}

export const PRIVILEGED_ROLE_KEYS = [
  'OWNER',
  'ADMIN',
  'MANAGER',
  'DEPARTMENT_HEAD',
  'PROJECT_MANAGER',
  'HR_ADMIN',
  'HR_MANAGER',
  'HR_EXECUTIVE',
  'PAYROLL_MANAGER',
  'REPORTING_MANAGER',
] as const;

export const PRIVILEGED_ROLES = new Set<string>(PRIVILEGED_ROLE_KEYS);

/**
 * Administrative, security, HR, payroll and governance permissions that classify a custom
 * or org-inherited role as privileged for workspace sign-in and password recovery assurance.
 */
export const PRIVILEGED_PERMISSION_KEYS = new Set<string>([
  PermissionKey.ORGANIZATION_UPDATE,
  PermissionKey.ORGANIZATION_ARCHIVE,
  PermissionKey.ORGANIZATION_RESTORE,
  PermissionKey.ORGANIZATION_DELETE,
  PermissionKey.ORGANIZATION_TRANSFER_OWNERSHIP,
  PermissionKey.ORGANIZATION_MEMBERS_INVITE,
  PermissionKey.ORGANIZATION_MEMBERS_REMOVE,
  PermissionKey.ORGANIZATION_MEMBERS_SUSPEND,
  PermissionKey.ORGANIZATION_MEMBERS_MANAGE_ROLES,
  PermissionKey.ORGANIZATION_ROLES_CREATE,
  PermissionKey.ORGANIZATION_ROLES_UPDATE,
  PermissionKey.ORGANIZATION_ROLES_DELETE,
  PermissionKey.WORKSPACE_UPDATE,
  PermissionKey.WORKSPACE_ARCHIVE,
  PermissionKey.WORKSPACE_RESTORE,
  PermissionKey.WORKSPACE_DELETE,
  PermissionKey.WORKSPACE_TRANSFER_OWNERSHIP,
  PermissionKey.WORKSPACE_MEMBERS_INVITE,
  PermissionKey.WORKSPACE_MEMBERS_EDIT,
  PermissionKey.WORKSPACE_MEMBERS_REMOVE,
  PermissionKey.WORKSPACE_MEMBERS_SUSPEND,
  PermissionKey.WORKSPACE_MEMBERS_DEACTIVATE,
  PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES,
  PermissionKey.WORKSPACE_ROLES_CREATE,
  PermissionKey.WORKSPACE_ROLES_UPDATE,
  PermissionKey.WORKSPACE_ROLES_DELETE,
  PermissionKey.PERMISSIONS_MANAGE,
  PermissionKey.SETTINGS_UPDATE,
  PermissionKey.SETTINGS_SECURITY,
  PermissionKey.AUDIT_READ,
  PermissionKey.AUDIT_EXPORT,
  PermissionKey.BILLING_MANAGE,
  PermissionKey.BILLING_SUBSCRIPTION_MANAGE,
  PermissionKey.BILLING_SEATS_MANAGE,
  PermissionKey.BILLING_PAYMENTS_MAKE,
  PermissionKey.INTEGRATIONS_MANAGE,
  PermissionKey.AI_MANAGE,
  PermissionKey.ORG_HIERARCHY_MANAGE,
  PermissionKey.EMPLOYEES_CREATE,
  PermissionKey.EMPLOYEES_EDIT,
  PermissionKey.EMPLOYEES_DELETE,
  PermissionKey.EMPLOYEES_MANAGE,
  PermissionKey.EMPLOYEES_EXPORT,
  PermissionKey.ATTENDANCE_APPROVE,
  PermissionKey.ATTENDANCE_MANAGE,
  PermissionKey.ATTENDANCE_SETTINGS_MANAGE,
  PermissionKey.LEAVE_APPROVE,
  PermissionKey.LEAVE_MANAGE,
  PermissionKey.APPROVAL_MANAGE,
  PermissionKey.APPROVAL_OVERRIDE,
  PermissionKey.APPROVAL_RULE_PUBLISH,
  PermissionKey.APPROVAL_VIEW_ALL,
  PermissionKey.APPROVAL_AUDIT_VIEW,
  PermissionKey.HRMS_EMPLOYEES_CREATE,
  PermissionKey.HRMS_EMPLOYEES_EDIT,
  PermissionKey.HRMS_EMPLOYEES_ARCHIVE,
  PermissionKey.HRMS_EMPLOYEES_BULK,
  PermissionKey.HRMS_CONFIDENTIAL_VIEW,
  PermissionKey.HRMS_CONFIDENTIAL_EDIT,
  PermissionKey.HRMS_DOCUMENTS_MANAGE,
  PermissionKey.HRMS_DOCUMENTS_CONFIDENTIAL,
  PermissionKey.HRMS_SETTINGS_MANAGE,
  PermissionKey.HRMS_AUDIT_VIEW,
  PermissionKey.HRMS_LEAVE_APPROVE,
  PermissionKey.HRMS_LEAVE_MANAGE,
  PermissionKey.HRMS_SHIFTS_MANAGE,
  PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE,
  PermissionKey.HRMS_POLICIES_MANAGE,
  PermissionKey.HRMS_PAYROLL_VIEW,
  PermissionKey.HRMS_COMPENSATION_VIEW,
  PermissionKey.HRMS_COMPENSATION_MANAGE,
  PermissionKey.HRMS_PAYROLL_PREPARE,
  PermissionKey.HRMS_PAYROLL_APPROVE,
  PermissionKey.HRMS_PAYROLL_SETTINGS_MANAGE,
  PermissionKey.HRMS_PAYROLL_DISBURSE,
  PermissionKey.HRMS_EXPENSES_APPROVE,
  PermissionKey.HRMS_LOANS_MANAGE,
  PermissionKey.HRMS_RECRUITMENT_MANAGE,
  PermissionKey.HRMS_OFFBOARDING_MANAGE,
]);

export interface PrivilegedRoleContext {
  grantedPermissionKeys?: Iterable<string> | null;
  orgRoleKey?: string | null;
  isOrgOwner?: boolean;
}

export function hasPrivilegedPermissions(permissionKeys?: Iterable<string> | null): boolean {
  if (!permissionKeys) return false;
  for (const key of permissionKeys) {
    if (PRIVILEGED_PERMISSION_KEYS.has(key)) return true;
  }
  return false;
}

export function isPrivilegedRoleKey(
  isOwner: boolean,
  roleKey?: string | null,
  context?: PrivilegedRoleContext,
): boolean {
  if (isOwner || PRIVILEGED_ROLES.has((roleKey || '').toUpperCase())) return true;
  if (context?.isOrgOwner) return true;
  if (context?.orgRoleKey && PRIVILEGED_ROLES.has(context.orgRoleKey.toUpperCase())) return true;
  return hasPrivilegedPermissions(context?.grantedPermissionKeys);
}

/** Sensitive account operations require a credential proven within this window. */
export const RECENT_AUTH_WINDOW_MS = 10 * 60 * 1000;

/** In-memory fallbacks are restricted to local development and automated tests (never staging). */
export function isLocalDevEnvironment(): boolean {
  return isLocalRuntime();
}

export function isDatabaseConnectionError(err: unknown): boolean {
  const e = err as { message?: string; code?: string; errorCode?: string } | undefined;
  const code = e?.code || e?.errorCode || '';
  const msg = e?.message || '';
  return (
    ['P1001', 'P1002', 'P1003'].includes(code) ||
    msg.includes("Can't reach database server") ||
    msg.includes('ECONNREFUSED') ||
    msg.includes('Connection terminated') ||
    msg.includes('connect ETIMEDOUT')
  );
}

/** Account lifecycle keys an authenticated client may read about itself. */
export interface RequestMeta {
  ipAddress: string;
  userAgent: string;
  requestId?: string;
  deviceToken?: string;
}
