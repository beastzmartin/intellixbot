/**
 * Navigation type maps.
 *
 * Root: session-driven screens (Parts 1–2) plus the Part 3 shell surfaces.
 * Tenant routes live under a keyed group (`${accountId}:${epoch}`), so a scope
 * change removes every tenant route and Back can never reach an earlier workspace.
 * Tenant detail routes carry the scope ids they were opened for; screens refuse
 * params that do not match the confirmed scope.
 */

import type {NavigatorScreenParams} from '@react-navigation/native';

export type TasksStackParamList = {
  TasksHome: undefined;
  TaskDetail: {taskId: string; workspaceId: string};
};

export type WorkspaceStackParamList = {
  WorkspaceHome: undefined;
  Invitations: {initialTab?: 'received' | 'sent'} | undefined;
  InviteCreate: undefined;
};

export type DirectoryStackParamList = {
  DirectoryHome: undefined;
  PersonDetail: {workspaceId: string; memberId: string; name: string};
  DepartmentDetail: {workspaceId: string; departmentId: string; name: string};
  TeamDetail: {organizationId: string; teamId: string; name: string};
};

export type AccountStackParamList = {
  AccountSecurity: undefined;
  ChangePassword: undefined;
  ReceivedInvitations: undefined;
};

export type TenantTabParamList = {
  WorkspaceTab: NavigatorScreenParams<WorkspaceStackParamList> | undefined;
  DirectoryTab: NavigatorScreenParams<DirectoryStackParamList> | undefined;
  TasksTab: NavigatorScreenParams<TasksStackParamList> | undefined;
  AccountTab: NavigatorScreenParams<AccountStackParamList> | undefined;
};

export type RootStackParamList = {
  Bootstrap: undefined;
  Locked: undefined;
  Restoring: undefined;
  Offline: undefined;
  AuthFlow: undefined;
  PhoneGate: undefined;
  Onboarding: undefined;
  // Part 3 shell surfaces (no tenant content)
  ShellPending: undefined;
  ScopeError: undefined;
  ChooseWorkspace: undefined;
  NoWorkspace: undefined;
  // Account screens reachable without a confirmed workspace
  OutsideAccount: NavigatorScreenParams<AccountStackParamList> | undefined;
  // Tenant (keyed by scope)
  Tenant: NavigatorScreenParams<TenantTabParamList> | undefined;
  WorkspaceSwitcher: undefined;
};

/** Internal auth flow stack — not exposed to the root navigator. */
export type AuthStackParamList = {
  MethodPicker: undefined;
  PhoneInput: undefined;
  OtpVerify: undefined;
  EmailInput: undefined;
  Password: undefined;
  EmailOtpVerify: undefined;
  AccountLink: undefined;
  PreAuthPhoneGate: undefined;
  Mfa: undefined;
};

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
