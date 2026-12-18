/**
 * API prefix and verified REST paths.
 *
 * The `/api/v1` prefix is resolved exactly once, here, by getApiBase().
 * Every path below is RELATIVE to that base and verified against
 * ../contracts/api/openapi.json (operation IDs are listed in the mobile README).
 * Callers never include `/api/v1` themselves; the transport rejects it.
 */

import {Platform} from 'react-native';

import {getEnvironment} from './environment';

export const API_PREFIX = '/api/v1';

export function getApiBase(): string {
  const {apiOrigin} = getEnvironment();
  return `${apiOrigin}${API_PREFIX}`;
}

/**
 * The contract's `clientPlatform` enum is WEB | ANDROID | IOS | API. Native
 * clients must send ANDROID or IOS so the server returns the refresh token in
 * the response body instead of only as an HttpOnly cookie (backend `publicTokens`).
 */
export type ClientPlatform = 'ANDROID' | 'IOS';

export function getClientPlatform(): ClientPlatform {
  return Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
}

const enc = encodeURIComponent;

/** Static paths (no parameters). */
export const API_PATHS = {
  PUBLIC_SITE: '/public/site',
  AUTH_PROVIDERS: '/auth/providers',
  AUTH_OTP_SEND: '/auth/otp/send',
  AUTH_OTP_VERIFY: '/auth/otp/verify',
  AUTH_OTP_RESEND: '/auth/otp/resend',
  AUTH_EMAIL_OTP_SEND: '/auth/email-otp/send',
  AUTH_LOGIN_PASSWORD: '/auth/login/password',
  AUTH_MFA_VERIFY: '/auth/mfa/verify',
  AUTH_PHONE_GATE_SEND: '/auth/phone-gate/send',
  AUTH_PHONE_GATE_VERIFY: '/auth/phone-gate/verify',
  AUTH_GOOGLE_NATIVE_START: '/auth/google/native/start',
  AUTH_GOOGLE_NATIVE: '/auth/google/native',
  AUTH_GOOGLE_LINK_CHALLENGE: '/auth/google/link/challenge',
  AUTH_GOOGLE_LINK_CONFIRM: '/auth/google/link/confirm',
  AUTH_REFRESH: '/auth/refresh',
  AUTH_LOGOUT: '/auth/logout',
  AUTH_SESSIONS: '/auth/sessions',
  AUTH_SESSIONS_REVOKE_OTHERS: '/auth/sessions/revoke-others',
  ME_ONBOARDING: '/me/onboarding',
  ME_CONTEXT: '/me/context',
  ME_CONTEXT_SWITCH: '/me/context/switch-workspace',
  ME_INVITATIONS: '/me/invitations',
  ACCOUNT_SECURITY: '/account/security',
  ACCOUNT_REAUTH_OTP: '/account/reauthenticate/otp',
  ACCOUNT_REAUTH: '/account/reauthenticate',
  ACCOUNT_IDENTIFIERS: '/account/identifiers',
  ACCOUNT_IDENTIFIERS_VERIFY: '/account/identifiers/verify',
  ACCOUNT_PASSWORD: '/account/password',
  // Repo unit 15 — registration, recovery, activation, profile, onboarding, security
  AUTH_REGISTER: '/auth/register',
  AUTH_REGISTER_VERIFY: '/auth/register/verify',
  AUTH_REGISTER_COMPLETE: '/auth/register/complete',
  AUTH_REGISTER_EMAIL_START: '/auth/register/email-start',
  AUTH_REGISTER_EMAIL_VERIFY: '/auth/register/email-verify',
  AUTH_REGISTER_PHONE_SEND: '/auth/register/phone-send',
  AUTH_REGISTER_PHONE_VERIFY: '/auth/register/phone-verify',
  AUTH_PASSWORD_FORGOT: '/auth/password/forgot',
  AUTH_PASSWORD_FORGOT_VERIFY: '/auth/password/forgot/verify',
  AUTH_PASSWORD_RESET: '/auth/password/reset',
  AUTH_CHALLENGES: '/auth/challenges',
  AUTH_LOGOUT_ALL: '/auth/logout-all',
  AUTH_ME: '/auth/me',
  ACTIVATION_PREVIEW: '/account-activation/preview',
  ACTIVATION_START: '/account-activation/start',
  ACTIVATION_VERIFY: '/account-activation/verify',
  INVITATION_TOKEN: '/invitations/token',
  USERS_ME: '/users/me',
  USERS_ME_AVATAR: '/users/me/avatar/upload',
  USERS_ME_ONBOARDING: '/users/me/onboarding',
  ME_ONBOARDING_CHECKLIST: '/me/onboarding/checklist',
  ME_ONBOARDING_CHECKLIST_DISMISS: '/me/onboarding/checklist/dismiss',
  ACCOUNT_SECURITY_EVENTS: '/account/security-events',
  ACCOUNT_IDENTIFIERS_RESOLVE: '/account/identifiers/resolve',
  ACCOUNT_GOOGLE: '/account/google',
  ACCOUNT_MFA_TOTP: '/account/mfa/totp',
  ACCOUNT_MFA_TOTP_CONFIRM: '/account/mfa/totp/confirm',
  ACCOUNT_MFA_TOTP_DISABLE: '/account/mfa/totp/disable',
  ACCOUNT_MFA_RECOVERY_CODES: '/account/mfa/recovery-codes',
  // Repo unit 13 — notifications, push, announcements (always the signed-in account)
  NOTIFICATIONS: '/notifications',
  NOTIFICATIONS_UNREAD_COUNT: '/notifications/unread-count',
  NOTIFICATIONS_UNREAD_BY_WORKSPACE: '/notifications/unread-by-workspace',
  NOTIFICATIONS_READ_ALL: '/notifications/read-all',
  NOTIFICATIONS_PREFERENCES: '/notifications/preferences',
  NOTIFICATIONS_QUIET_HOURS: '/notifications/quiet-hours',
  NOTIFICATIONS_CONSENTS: '/notifications/consents',
  NOTIFICATIONS_PUSH_STATUS: '/notifications/push-status',
  NOTIFICATIONS_DEVICES: '/notifications/devices',
  NOTIFICATIONS_MUTES: '/notifications/mutes',
  NOTIFICATIONS_PUSH_RECEIPTS: '/notifications/push/receipts',
  PUSH_SUBSCRIPTIONS: '/push/subscriptions',
  ME_ANNOUNCEMENTS: '/me/announcements',
  ME_ANNOUNCEMENTS_PREFERENCES: '/me/announcements/preferences',
  // Repo unit 14 — search and cross-workspace context
  SEARCH: '/search',
  ME_MY_WORK: '/me/my-work',
  ME_ORGANIZATIONS: '/me/organizations',
  ME_WORKSPACES: '/me/workspaces',
  ME_WORKSPACES_REORDER: '/me/workspaces/reorder',
  ME_DASHBOARDS_RESOLVE: '/me/dashboards/resolve',
} as const;

export type StaticApiPath = (typeof API_PATHS)[keyof typeof API_PATHS];

/** Paths that are called before a session exists; the interceptor never adds a token. */
export const PRE_SESSION_PATHS: ReadonlySet<string> = new Set<string>([
  API_PATHS.PUBLIC_SITE,
  API_PATHS.AUTH_PROVIDERS,
  API_PATHS.AUTH_OTP_SEND,
  API_PATHS.AUTH_OTP_VERIFY,
  API_PATHS.AUTH_OTP_RESEND,
  API_PATHS.AUTH_EMAIL_OTP_SEND,
  API_PATHS.AUTH_LOGIN_PASSWORD,
  API_PATHS.AUTH_MFA_VERIFY,
  API_PATHS.AUTH_PHONE_GATE_SEND,
  API_PATHS.AUTH_PHONE_GATE_VERIFY,
  API_PATHS.AUTH_GOOGLE_NATIVE_START,
  API_PATHS.AUTH_GOOGLE_NATIVE,
  API_PATHS.AUTH_GOOGLE_LINK_CHALLENGE,
  API_PATHS.AUTH_GOOGLE_LINK_CONFIRM,
  API_PATHS.AUTH_REFRESH,
  // Repo unit 15: the person has no session yet (tokens travel in bodies, never in URLs).
  API_PATHS.AUTH_REGISTER,
  API_PATHS.AUTH_PASSWORD_FORGOT,
  API_PATHS.AUTH_PASSWORD_RESET,
  API_PATHS.AUTH_CHALLENGES,
  API_PATHS.ACTIVATION_PREVIEW,
  API_PATHS.ACTIVATION_START,
  API_PATHS.ACTIVATION_VERIFY,
  API_PATHS.INVITATION_TOKEN,
]);

/** Parameterised paths. Scope travels only in the path, as the contract declares. */
export const apiPaths = {
  authSession: (sessionId: string): string => `/auth/sessions/${enc(sessionId)}`,
  /** Master Prompt 05 inventory routes (scanner, offline sync gateway, material requests). */
  inventory: (
    workspaceId: string,
    sub:
      | 'scan/resolve'
      | 'sync/capabilities'
      | 'sync/commands'
      | 'material-requests'
      | 'my-custody'
      | 'locations'
      | 'items',
  ): string => `/workspaces/${enc(workspaceId)}/inventory/${sub}`,
  inventorySyncCommand: (workspaceId: string, clientCommandId: string): string =>
    `/workspaces/${enc(workspaceId)}/inventory/sync/commands/${enc(clientCommandId)}`,
  inventoryMaterialRequest: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/inventory/material-requests/${enc(requestId)}`,
  workspacePeople: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/people`,
  workspacePerson: (workspaceId: string, memberId: string): string =>
    `/workspaces/${enc(workspaceId)}/people/${enc(memberId)}`,
  workspaceDepartments: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/departments`,
  department: (departmentId: string): string => `/departments/${enc(departmentId)}`,
  departmentMembers: (departmentId: string): string =>
    `/departments/${enc(departmentId)}/members`,
  organizationTeams: (organizationId: string): string =>
    `/organizations/${enc(organizationId)}/teams`,
  team: (teamId: string): string => `/teams/${enc(teamId)}`,
  workspaceInvitations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/invitations`,
  workspaceRoles: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/roles`,
  workspacePermissions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/permissions`,
  workspaceLeave: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/leave`,
  invitationAccept: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/accept`,
  invitationDecline: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/decline`,
  invitationResend: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/resend`,
  invitationRevoke: (invitationId: string): string =>
    `/invitations/${enc(invitationId)}/revoke`,

  // Part 8 — Approvals
  workspaceApprovalDashboard: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/approval-dashboard`,
  workspaceApprovalPermissions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/approval-permissions`,
  workspaceApprovals: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/approvals`,
  workspaceApprovalsBulk: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/approvals/bulk`,
  workspaceApprovalDelegations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/approval-delegations`,
  approvalDelegation: (delegationId: string): string =>
    `/approval-delegations/${enc(delegationId)}`,
  approvalDetail: (approvalId: string): string => `/approvals/${enc(approvalId)}`,
  approvalDecisions: (approvalId: string): string => `/approvals/${enc(approvalId)}/decisions`,
  approvalResubmit: (approvalId: string): string => `/approvals/${enc(approvalId)}/resubmit`,
  approvalWithdraw: (approvalId: string): string => `/approvals/${enc(approvalId)}/withdraw`,
  approvalCancel: (approvalId: string): string => `/approvals/${enc(approvalId)}/cancel`,
  approvalComments: (approvalId: string): string => `/approvals/${enc(approvalId)}/comments`,
  approvalDelegate: (approvalId: string): string => `/approvals/${enc(approvalId)}/delegate`,
  approvalReassign: (approvalId: string): string => `/approvals/${enc(approvalId)}/reassign`,
  approvalEscalate: (approvalId: string): string => `/approvals/${enc(approvalId)}/escalate`,
  approvalOverride: (approvalId: string): string => `/approvals/${enc(approvalId)}/override`,
  approvalResolveApprovers: (approvalId: string): string =>
    `/approvals/${enc(approvalId)}/resolve-approvers`,
  approvalRetryActions: (approvalId: string): string =>
    `/approvals/${enc(approvalId)}/retry-actions`,
  approvalAttachments: (approvalId: string): string =>
    `/approvals/${enc(approvalId)}/attachments`,
  taskApproval: (taskId: string): string => `/tasks/${enc(taskId)}/approval`,
  taskApprovalSubmit: (taskId: string): string => `/tasks/${enc(taskId)}/approval/submit`,

  // Part 8 — Ideas & Idea AI
  workspaceIdeas: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ideas`,
  workspaceIdeasMeta: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ideas/meta`,
  workspaceIdeasStats: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/stats`,
  workspaceIdeasBoard: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/board`,
  workspaceIdea: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}`,
  workspaceIdeaArchive: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/archive`,
  workspaceIdeaRestore: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/restore`,
  workspaceIdeaMove: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/move`,
  workspaceIdeaVote: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/vote`,
  workspaceIdeaFollow: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/follow`,
  workspaceIdeaComments: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/comments`,
  workspaceIdeaComment: (workspaceId: string, ideaId: string, commentId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/comments/${enc(commentId)}`,
  workspaceIdeaReactions: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/reactions`,
  workspaceIdeaActivity: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/activity`,
  workspaceIdeaAttachments: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/attachments`,
  workspaceIdeaAttachment: (workspaceId: string, ideaId: string, assetId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/attachments/${enc(assetId)}`,
  workspaceIdeaReviewSubmit: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/review/submit`,
  workspaceIdeaReviewDecision: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/review/decision`,
  workspaceIdeaReviewHistory: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/review/history`,
  workspaceIdeaConversionPrefill: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/conversion/prefill`,
  workspaceIdeaConvert: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/convert`,
  workspaceIdeaConversion: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/conversion`,
  workspaceIdeaConversionRetry: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ideas/${enc(ideaId)}/conversion/retry`,
  workspaceIdeaAiContext: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/context`,
  workspaceIdeaAiTranscribe: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/transcribe`,
  workspaceIdeaAiTranscribeUpload: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/transcribe/upload`,
  workspaceIdeaAiStructure: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/structure`,
  workspaceIdeaAiActions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/actions`,
  workspaceIdeaAiSimilar: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/similar`,
  workspaceIdeaAiDiscussionSummary: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/${enc(ideaId)}/discussion-summary`,
  workspaceIdeaAiProposal: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/${enc(ideaId)}/proposal`,
  workspaceIdeaAiTaskPlan: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/${enc(ideaId)}/task-plan`,
  workspaceIdeaAiLinkTasks: (workspaceId: string, ideaId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/ideas/${enc(ideaId)}/link-tasks`,

  // Part 8 — AI Engine & AI Task Creator
  workspaceAiOverview: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ai`,
  workspaceAiVoiceCapabilities: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/voice/capabilities`,
  workspaceAiGenerate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/generate`,
  workspaceAiRewrite: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/rewrite`,
  workspaceAiSummarize: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/summarize`,
  workspaceAiTranslate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/translate`,
  workspaceAiUsage: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ai/usage`,
  /** "Ask about my work" (ai-assistant.service.ts ask()): read-only lookups run as the caller. */
  workspaceAiAsk: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ai/ask`,
  /** Workspace speech-to-text (feature audio.transcribe), multipart field `file`. */
  workspaceAiTranscribeUpload: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/transcribe/upload`,
  workspaceAiTranscribe: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/transcribe`,
  /** Integrations hub (Mobile Part 15): integrations-hub workspace-integrations.controller.ts. */
  workspaceIntegrations: (
    workspaceId: string,
    sub: 'catalog' | 'connections' | 'activity' | 'usage' | 'mcp-executions',
  ): string => `/workspaces/${enc(workspaceId)}/integrations/${sub}`,
  workspaceIntegrationConnection: (workspaceId: string, id: string, action?: 'jobs' | 'test' | 'enabled'): string =>
    `/workspaces/${enc(workspaceId)}/integrations/connections/${enc(id)}${action ? `/${action}` : ''}`,
  workspaceMcpDecision: (workspaceId: string, executionId: string): string =>
    `/workspaces/${enc(workspaceId)}/integrations/mcp-executions/${enc(executionId)}/decision`,
  /** Personal connections (public-integrations.controller.ts PersonalIntegrationsController). */
  myGoogleCalendar: (): string => '/me/integrations/google-calendar',
  myGoogleCalendarConnect: (): string => '/me/integrations/google-calendar/connect',
  myGoogleCalendarResync: (id: string): string => `/me/integrations/google-calendar/${enc(id)}/resync`,
  myGoogleCalendarSettings: (id: string): string => `/me/integrations/google-calendar/${enc(id)}/settings`,
  myIntegrationConnection: (id: string, action?: 'test' | 'enabled'): string =>
    `/me/integrations/connections/${enc(id)}${action ? `/${action}` : ''}`,
  /** Inventory stock (Mobile Part 16): inventory-stock.controller.ts. */
  inventoryStock: (
    workspaceId: string,
    sub: 'stock/overview' | 'stock' | 'stock/movements' | 'stock/receipts' | 'stock/issues' | 'stock/adjustments' | 'stock/replenishment' | 'reservations' | 'transfers',
  ): string => `/workspaces/${enc(workspaceId)}/inventory/${sub}`,
  inventoryItemStock: (workspaceId: string, itemId: string): string =>
    `/workspaces/${enc(workspaceId)}/inventory/stock/items/${enc(itemId)}`,
  inventoryTransferAction: (workspaceId: string, id: string, action: 'receive' | 'dispatch' | 'cancel'): string =>
    `/workspaces/${enc(workspaceId)}/inventory/transfers/${enc(id)}/${action}`,
  inventoryTransfer: (workspaceId: string, id: string): string =>
    `/workspaces/${enc(workspaceId)}/inventory/transfers/${enc(id)}`,
  /** Notification delivery center + analytics (notification-command-center.service.ts). */
  workspaceNotificationDelivery: (workspaceId: string, deliveryId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/deliveries/${enc(deliveryId)}`,
  workspaceNotificationDeliveryRetry: (workspaceId: string, deliveryId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/deliveries/${enc(deliveryId)}/retry`,
  workspaceNotificationDeliveryResolve: (workspaceId: string, deliveryId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/deliveries/${enc(deliveryId)}/resolve`,
  workspaceNotificationAnalytics: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/analytics`,
  workspaceAiBilling: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/billing`,
  workspaceBilling: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/billing`,
  workspaceModularBilling: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/billing/modular`,
  // Notification Command Center (DEC-351)
  workspaceNotificationOverview: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/alerts-wallet-overview`,
  workspaceNotificationSenderModes: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/sender-modes`,
  workspaceNotificationDeliveries: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/notifications/deliveries`,
  workspaceWalletAlert: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/billing/wallet/alert`,
  workspaceNotificationSpend: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/billing/notification-spend`,
  workspaceTasksAiContext: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/context`,
  workspaceTasksAiTranscribe: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/transcribe`,
  workspaceTasksAiTranscribeUpload: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/transcribe/upload`,
  workspaceTasksAiDrafts: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/drafts`,
  workspaceTasksAiRegenerate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/drafts/regenerate`,
  workspaceTasksAiValidate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/drafts/validate`,
  workspaceTasksAiAssist: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/assist`,
  workspaceTasksAiCreate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/ai/create`,
  workspaceProjects: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/projects`,

  // Part 9 — Dashboard & analytics
  meTasks: (): string => '/me/tasks',
  meAnalytics: (): string => '/me/analytics',
  projectAnalytics: (projectId: string): string => `/projects/${enc(projectId)}/analytics`,
  departmentAnalytics: (departmentId: string): string => `/departments/${enc(departmentId)}/analytics`,
  organizationAnalytics: (organizationId: string): string =>
    `/organizations/${enc(organizationId)}/analytics`,
  workspaceDashboardSummary: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/dashboard-summary`,
  workspaceDashboardFilterOptions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/dashboards/filters/options`,
  workspaceDashboards: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/dashboards`,
  dashboardQuery: (dashboardId: string): string => `/dashboards/${enc(dashboardId)}/query`,

  // Part 9 — Workload
  workspaceWorkload: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/workload`,

  // Location Intelligence (location-intel.controller.ts)
  locationIntel: (workspaceId: string, sub: string): string =>
    `/workspaces/${enc(workspaceId)}/location-intelligence/${sub}`,

  // Part 9 — Attendance & leave (hr.controller.ts)
  workspaceAttendance: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/attendance`,
  workspaceAttendanceCheckIn: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/check-in`,
  workspaceAttendanceCheckOut: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/check-out`,
  workspaceAttendanceUnresolvedPunches: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/my/unresolved-punches`,
  workspaceAttendanceCapabilities: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/capabilities`,
  workspaceAttendanceBreakStart: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/break-start`,
  workspaceAttendanceBreakEnd: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/break-end`,
  workspaceAttendanceOfflineSync: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/offline-sync`,
  workspaceAttendanceSelfie: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/selfie`,
  workspaceAttendanceCaptureChallenges: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/capture-challenges`,
  workspaceAttendanceMyTrustedDevices: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/trusted-devices/me`,
  workspaceAttendanceRevokeMyDevice: (workspaceId: string, deviceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/trusted-devices/me/${enc(deviceId)}/revoke`,
  workspaceAttendanceTrustedDevices: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/trusted-devices`,
  workspaceAttendanceDecideDevice: (workspaceId: string, deviceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/trusted-devices/${enc(deviceId)}/decide`,
  workspaceAttendanceVerificationReviews: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/verification-reviews`,
  workspaceAttendanceDecideReview: (workspaceId: string, reviewId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/verification-reviews/${enc(reviewId)}/decide`,
  workspaceAttendanceAppealReview: (workspaceId: string, reviewId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/verification-reviews/${enc(reviewId)}/appeal`,
  workspaceAttendanceVerificationTimeline: (workspaceId: string, recordId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/${enc(recordId)}/verification-timeline`,
  workspaceAttendanceSettings: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/settings`,
  workspaceAttendancePrivacy: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/privacy`,
  workspaceAttendanceLocationConsent: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/location-consent`,
  workspaceAttendancePunchEvents: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/punch-events`,
  workspaceAttendanceBulkCorrect: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/bulk-correct`,
  workspaceAttendancePolicyAllowances: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/policies/my-allowances`,
  workspaceAttendancePolicyTeamOverview: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/policies/team-overview`,
  workspaceAttendanceCommandCenterOverview: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/overview`,
  workspaceAttendanceCommandCenterLiveBoard: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/live-board`,
  workspaceAttendanceCommandCenterOrgBreakdown: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/org-breakdown`,
  workspaceAttendanceCommandCenterExceptions: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/exceptions`,
  workspaceAttendanceCommandCenterRecords: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/records`,
  workspaceAttendanceCommandCenterFilters: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/filters`,
  workspaceAttendanceCommandCenterEmployeeDetail: (workspaceId: string, employeeId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/command-center/employees/${enc(employeeId)}`,
  workspaceAttendanceCalendarEmployee: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/calendar/employee`,
  workspaceAttendanceCalendarHeatmap: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/calendar/heatmap`,
  workspaceAttendanceCalendarMatrix: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/calendar/matrix`,
  workspaceAttendanceCalendarDayDetail: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/calendar/day-detail`,
  workspaceAttendanceCorrections: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/corrections`,
  workspaceAttendanceDecideCorrection: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/corrections/${enc(requestId)}/decide`,
  workspaceAttendanceOperationsOverview: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/operations/overview`,
  workspaceAttendanceUnifiedApprovals: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified`,
  workspaceAttendanceUnifiedApprovalDetail: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified/${enc(requestId)}`,
  workspaceAttendanceUnifiedApprovalDecide: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified/${enc(requestId)}/decide`,
  workspaceAttendanceUnifiedApprovalResubmit: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified/${enc(requestId)}/resubmit`,
  workspaceAttendanceUnifiedApprovalWithdraw: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified/${enc(requestId)}/withdraw`,
  workspaceAttendanceUnifiedApprovalComments: (workspaceId: string, requestId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/approvals/unified/${enc(requestId)}/comments`,
  workspaceAttendanceSubmitDispute: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/disputes`,
  workspaceAttendanceMissingPunchQueue: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/missing-punches/queue`,
  workspaceAttendanceResolveMissingPunch: (workspaceId: string, recordId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/missing-punches/${enc(recordId)}/resolve`,
  workspaceAttendanceSupervisorRoster: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/supervisor/roster`,
  workspaceAttendanceSupervisorMark: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/supervisor/mark`,
  workspaceAttendanceFieldOverview: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/overview`,
  workspaceAttendanceFieldBoard: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/board`,
  workspaceAttendanceFieldLocations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/locations`,
  workspaceAttendanceFieldAuthorizations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/authorizations`,
  workspaceAttendanceFieldAuthorizationDecide: (workspaceId: string, authorizationId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/authorizations/${enc(authorizationId)}/decide`,
  workspaceAttendanceFieldVisits: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/visits`,
  workspaceAttendanceFieldVisitStartTravel: (workspaceId: string, visitId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/visits/${enc(visitId)}/start-travel`,
  workspaceAttendanceFieldVisitCheckIn: (workspaceId: string, visitId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/visits/${enc(visitId)}/check-in`,
  workspaceAttendanceFieldVisitComplete: (workspaceId: string, visitId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/visits/${enc(visitId)}/complete`,
  workspaceAttendanceFieldVisitSupervisorVerify: (workspaceId: string, visitId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/visits/${enc(visitId)}/supervisor-verify`,
  workspaceAttendanceFieldTimeline: (workspaceId: string, employeeId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/timeline/${enc(employeeId)}`,
  workspaceAttendanceFieldSwitchWorkMode: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/work-mode/switch`,
  workspaceAttendanceFieldWorkModeRequests: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/field/work-mode/requests`,
  workspaceLeaveRequests: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/leave-requests`,
  workspaceLeaveApprove: (workspaceId: string, leaveId: string): string =>
    `/workspaces/${enc(workspaceId)}/leave-requests/${enc(leaveId)}/approve`,
  workspaceLeaveReject: (workspaceId: string, leaveId: string): string =>
    `/workspaces/${enc(workspaceId)}/leave-requests/${enc(leaveId)}/reject`,
  workspaceLeaveCancel: (workspaceId: string, leaveId: string): string =>
    `/workspaces/${enc(workspaceId)}/leave-requests/${enc(leaveId)}/cancel`,

  // Part 9 — Report Center (generated-reports.controller.ts, report-ai.controller.ts)
  reportBuilderTypes: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/report-builder/types`,
  reportBuilderColumns: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/report-builder/columns`,
  reportBuilderSettings: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/report-builder/settings`,
  generatedReports: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports`,
  generatedReport: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}`,
  generatedReportStatus: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}/status`,
  generatedReportData: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}/data`,
  generatedReportRetry: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}/retry`,
  generatedReportDownloadLink: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}/download-link`,
  generatedReportDownload: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/generated-reports/${enc(reportId)}/download`,
  reportAiContext: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/reports/context`,
  reportAiInsights: (workspaceId: string, reportId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/reports/generated/${enc(reportId)}/insights`,

  // Part 10 (repo unit 10) — task editing & collaboration. Controllers: tasks.controller.ts,
  // task-relations.controller.ts, labels.controller.ts, task-statuses.controller.ts,
  // projects.controller.ts, task-lists.controller.ts, integrations/files.controller.ts.
  taskQuery: (): string => '/tasks/query',
  taskBulk: (): string => '/tasks/bulk',
  taskBulkMoveProject: (): string => '/tasks/bulk-move-project',
  task: (taskId: string): string => `/tasks/${enc(taskId)}`,
  taskAssignees: (taskId: string): string => `/tasks/${enc(taskId)}/assignees`,
  taskAssignee: (taskId: string, userId: string): string =>
    `/tasks/${enc(taskId)}/assignees/${enc(userId)}`,
  taskMove: (taskId: string): string => `/tasks/${enc(taskId)}/move`,
  taskReorder: (taskId: string): string => `/tasks/${enc(taskId)}/reorder`,
  taskReparent: (taskId: string): string => `/tasks/${enc(taskId)}/reparent`,
  taskDuplicate: (taskId: string): string => `/tasks/${enc(taskId)}/duplicate`,
  projectTasks: (projectId: string): string => `/projects/${enc(projectId)}/tasks`,
  taskListTasks: (taskListId: string): string => `/task-lists/${enc(taskListId)}/tasks`,
  workspaceTaskStatuses: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/task-statuses`,
  workspaceTaskCreateContext: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/tasks/create-context`,
  workspaceLabels: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/labels`,
  label: (labelId: string): string => `/labels/${enc(labelId)}`,
  taskLabels: (taskId: string): string => `/tasks/${enc(taskId)}/labels`,
  taskLabel: (taskId: string, labelId: string): string =>
    `/tasks/${enc(taskId)}/labels/${enc(labelId)}`,
  projectTaskLists: (projectId: string): string => `/projects/${enc(projectId)}/task-lists`,
  taskWatchers: (taskId: string): string => `/tasks/${enc(taskId)}/watchers`,
  taskWatcher: (taskId: string, userId: string): string =>
    `/tasks/${enc(taskId)}/watchers/${enc(userId)}`,
  taskComments: (taskId: string): string => `/tasks/${enc(taskId)}/comments`,
  taskCommentTranscriptRetry: (taskId: string, commentId: string): string =>
    `/tasks/${enc(taskId)}/comments/${enc(commentId)}/transcript/retry`,
  taskCommentTranscript: (taskId: string, commentId: string): string =>
    `/tasks/${enc(taskId)}/comments/${enc(commentId)}/transcript`,
  taskCommentReactions: (taskId: string, commentId: string): string =>
    `/tasks/${enc(taskId)}/comments/${enc(commentId)}/reactions`,
  comment: (commentId: string): string => `/comments/${enc(commentId)}`,
  taskAttachments: (taskId: string): string => `/tasks/${enc(taskId)}/attachments`,
  taskAttachmentUpload: (taskId: string): string => `/tasks/${enc(taskId)}/attachments/upload`,
  attachmentDownload: (attachmentId: string): string =>
    `/attachments/${enc(attachmentId)}/download`,
  attachment: (attachmentId: string): string => `/attachments/${enc(attachmentId)}`,
  workspaceFileUpload: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/files/upload`,
  fileAsset: (assetId: string): string => `/files/assets/${enc(assetId)}`,
  fileAssetPresignedUrl: (assetId: string): string => `/files/assets/${enc(assetId)}/presigned-url`,
  fileAssetDownload: (assetId: string): string => `/files/assets/${enc(assetId)}/download`,
  taskActivity: (taskId: string): string => `/tasks/${enc(taskId)}/activity`,
  dependency: (dependencyId: string): string => `/dependencies/${enc(dependencyId)}`,
  relationship: (relationshipId: string): string => `/relationships/${enc(relationshipId)}`,
  taskDependencies: (taskId: string): string => `/tasks/${enc(taskId)}/dependencies`,
  taskRelationships: (taskId: string): string => `/tasks/${enc(taskId)}/relationships`,
  checklistItem: (itemId: string): string => `/checklist-items/${enc(itemId)}`,

  // Repo unit 11 — recurrence, reminders, completion proof, location, templates, checklists.
  // Controllers: tasks.controller.ts, checklists.controller.ts, approvals.controller.ts.
  taskRecurrence: (taskId: string): string => `/tasks/${enc(taskId)}/recurrence`,
  taskRecurrenceNext: (taskId: string): string => `/tasks/${enc(taskId)}/recurrence/next`,
  taskReminders: (taskId: string): string => `/tasks/${enc(taskId)}/reminders`,
  taskReminderLogs: (taskId: string): string => `/tasks/${enc(taskId)}/reminders/logs`,
  taskCompletionReadiness: (taskId: string): string => `/tasks/${enc(taskId)}/completion-readiness`,
  /** POST advisory AI summary of a task's completion evidence (reviewers with task.approve). */
  taskProofAiSummary: (workspaceId: string, taskId: string): string => `/workspaces/${enc(workspaceId)}/tasks/${enc(taskId)}/proofs/ai-summary`,
  taskCompletionProof: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proof`,
  taskCompletionProofs: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proofs`,
  taskCompletionProofReview: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proofs/review`,
  taskLocationVerify: (taskId: string): string => `/tasks/${enc(taskId)}/location/verify`,
  taskLocationException: (taskId: string): string => `/tasks/${enc(taskId)}/location/exception`,
  taskLocationExceptionReview: (taskId: string): string => `/tasks/${enc(taskId)}/location/exception/review`,
  taskLocationVerifications: (taskId: string): string => `/tasks/${enc(taskId)}/location/verifications`,
  taskLocationState: (taskId: string): string => `/tasks/${enc(taskId)}/location`,
  taskLocationCheckIn: (taskId: string): string => `/tasks/${enc(taskId)}/location/check-in`,
  taskLocationCheckOut: (taskId: string): string => `/tasks/${enc(taskId)}/location/check-out`,
  taskLocationCheckpoint: (taskId: string, checkpointId: string): string => `/tasks/${enc(taskId)}/location/checkpoints/${enc(checkpointId)}/verify`,
  taskLocationExceptions: (taskId: string): string => `/tasks/${enc(taskId)}/location/exceptions`,
  taskApprovalRequests: (taskId: string): string => `/tasks/${enc(taskId)}/approval-requests`,
  workspaceTaskTemplates: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/task-templates`,
  taskTemplate: (templateId: string): string => `/task-templates/${enc(templateId)}`,
  workspaceTaskTemplateResolve: (workspaceId: string, templateId: string): string =>
    `/workspaces/${enc(workspaceId)}/task-templates/${enc(templateId)}/resolve`,
  taskChecklists: (taskId: string): string => `/tasks/${enc(taskId)}/checklists`,
  taskChecklistsReorder: (taskId: string): string => `/tasks/${enc(taskId)}/checklists/reorder`,
  checklist: (checklistId: string): string => `/checklists/${enc(checklistId)}`,
  checklistDuplicate: (checklistId: string): string => `/checklists/${enc(checklistId)}/duplicate`,
  checklistItems: (checklistId: string): string => `/checklists/${enc(checklistId)}/items`,
  checklistItemsReorder: (checklistId: string): string => `/checklists/${enc(checklistId)}/items/reorder`,
  checklistItemAction: (itemId: string, action: 'duplicate' | 'archive' | 'restore' | 'submit-proof' | 'review'): string =>
    `/checklist-items/${enc(itemId)}/${action}`,
  checklistItemSubmissions: (itemId: string): string => `/checklist-items/${enc(itemId)}/submissions`,
  workspaceChecklistReviewQueue: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/checklists/review-queue`,

  // Repo unit 12 — projects, folders, task lists, approval structure.
  // Controllers: projects.controller.ts, folders.controller.ts, task-lists.controller.ts, approvals/hierarchy/hierarchy.controller.ts.
  workspaceProjectsSummary: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/projects/summary`,
  workspaceProjectTemplates: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/project-templates`,
  projectPermissionMatrix: (): string => '/projects/permission-matrix',
  project: (projectId: string): string => `/projects/${enc(projectId)}`,
  projectSub: (
    projectId: string,
    sub:
      | 'access'
      | 'overview'
      | 'workload'
      | 'reports'
      | 'activity'
      | 'export'
      | 'impact'
      | 'bookmark'
      | 'progress/manual'
      | 'progress/history'
      | 'eligible-assignees'
      | 'notification-preferences'
      | 'archive'
      | 'restore'
      | 'duplicate'
      | 'templates'
      | 'members'
      | 'members/history'
      | 'departments'
      | 'task-groups'
      | 'task-groups/reorder'
      | 'milestones'
      | 'milestones/reorder'
      | 'files'
      | 'comments'
      | 'comments/mark-read'
      | 'folders'
      | 'approval-structure'
      | 'membership-request',
  ): string => `/projects/${enc(projectId)}/${sub}`,
  projectMember: (projectId: string, userId: string): string => `/projects/${enc(projectId)}/members/${enc(userId)}`,
  projectMemberRole: (projectId: string, userId: string): string => `/projects/${enc(projectId)}/members/${enc(userId)}/role`,
  projectMemberPermissions: (projectId: string, userId: string): string => `/projects/${enc(projectId)}/members/${enc(userId)}/permissions`,
  projectDepartment: (projectId: string, departmentId: string): string => `/projects/${enc(projectId)}/departments/${enc(departmentId)}`,
  projectTaskGroup: (projectId: string, groupId: string): string => `/projects/${enc(projectId)}/task-groups/${enc(groupId)}`,
  projectMilestone: (projectId: string, milestoneId: string): string => `/projects/${enc(projectId)}/milestones/${enc(milestoneId)}`,
  projectMilestoneTasks: (projectId: string, milestoneId: string): string => `/projects/${enc(projectId)}/milestones/${enc(milestoneId)}/tasks`,
  projectMilestoneDependencies: (projectId: string, milestoneId: string): string =>
    `/projects/${enc(projectId)}/milestones/${enc(milestoneId)}/dependencies`,
  projectMilestoneDependency: (projectId: string, milestoneId: string, dependsOnMilestoneId: string): string =>
    `/projects/${enc(projectId)}/milestones/${enc(milestoneId)}/dependencies/${enc(dependsOnMilestoneId)}`,
  projectFile: (projectId: string, fileId: string): string => `/projects/${enc(projectId)}/files/${enc(fileId)}`,
  projectFileDownload: (projectId: string, fileId: string): string => `/projects/${enc(projectId)}/files/${enc(fileId)}/download`,
  projectFileVersions: (projectId: string, fileId: string): string => `/projects/${enc(projectId)}/files/${enc(fileId)}/versions`,
  projectComment: (projectId: string, commentId: string): string => `/projects/${enc(projectId)}/comments/${enc(commentId)}`,
  projectCommentReactions: (projectId: string, commentId: string): string => `/projects/${enc(projectId)}/comments/${enc(commentId)}/reactions`,
  projectCommentPin: (projectId: string, commentId: string): string => `/projects/${enc(projectId)}/comments/${enc(commentId)}/pin`,
  taskList: (taskListId: string): string => `/task-lists/${enc(taskListId)}`,
  taskListMove: (taskListId: string): string => `/task-lists/${enc(taskListId)}/move`,
  taskListReorder: (taskListId: string): string => `/task-lists/${enc(taskListId)}/reorder`,
  folder: (folderId: string): string => `/folders/${enc(folderId)}`,
  folderMove: (folderId: string): string => `/folders/${enc(folderId)}/move`,
  // ---- Repo unit 15
  authChallenge: (challengeId: string): string => `/auth/challenges/${enc(challengeId)}`,
  onboardingStep: (step: 'welcome' | 'workspace' | 'join' | 'business' | 'profile' | 'team' | 'first-action' | 'skip'): string => `/me/onboarding/${step}`,
  accountIdentifier: (type: 'email' | 'phone'): string => `/account/identifiers/${enc(type)}`,
  accountLoginMethod: (method: string): string => `/account/login-methods/${enc(method)}`,
  invitationByToken: (token: string): string => `/invitations/token/${enc(token)}`,
  // ---- Repo unit 16 (memberId = workspace membership id; userId = account id — never interchangeable)
  workspaceMembers: (w: string): string => `/workspaces/${enc(w)}/members`,
  workspaceMember: (w: string, memberId: string): string => `/workspaces/${enc(w)}/members/${enc(memberId)}`,
  workspaceMemberSub: (w: string, memberId: string, sub: 'role' | 'suspend' | 'reactivate' | 'deactivate' | 'convert-guest' | 'impact' | 'module-access'): string =>
    `/workspaces/${enc(w)}/members/${enc(memberId)}/${sub}`,
  workspaceMembersBulk: (w: string): string => `/workspaces/${enc(w)}/members/bulk`,
  workspaceMemberReporting: (w: string, userId: string): string => `/workspaces/${enc(w)}/members/${enc(userId)}/reporting`,
  workspaceOrgChart: (w: string): string => `/workspaces/${enc(w)}/org-chart`,
  peoplePresets: (w: string): string => `/workspaces/${enc(w)}/people/presets`,
  peopleCheckIdentity: (w: string): string => `/workspaces/${enc(w)}/people/check-identity`,
  peopleAccounts: (w: string): string => `/workspaces/${enc(w)}/people/accounts`,
  peopleAccountsBulk: (w: string): string => `/workspaces/${enc(w)}/people/accounts/bulk`,
  peopleAccountAction: (w: string, memberId: string, action: 'activate' | 'resend'): string =>
    `/workspaces/${enc(w)}/people/accounts/${enc(memberId)}/${action}`,
  peopleAccountContact: (w: string, memberId: string): string => `/workspaces/${enc(w)}/people/accounts/${enc(memberId)}/contact`,
  personSub: (w: string, memberId: string, sub: 'departments' | 'projects' | 'access' | 'password-reset-request'): string =>
    `/workspaces/${enc(w)}/people/${enc(memberId)}/${sub}`,
  workspaceInvitationsBulk: (w: string): string => `/workspaces/${enc(w)}/invitations/bulk`,
  workspaceInvitationsCsv: (w: string): string => `/workspaces/${enc(w)}/invitations/import-csv`,
  invitation: (invitationId: string): string => `/invitations/${enc(invitationId)}`,
  invitationAction: (invitationId: string, action: 'retry' | 'extend'): string => `/invitations/${enc(invitationId)}/${action}`,
  organizationInvitations: (o: string): string => `/organizations/${enc(o)}/invitations`,
  automations: (w: string): string => `/workspaces/${enc(w)}/automations`,
  organization: (o: string): string => `/organizations/${enc(o)}`,
  organizationMembers: (o: string): string => `/organizations/${enc(o)}/members`,
  organizationMemberAction: (o: string, memberId: string, action: 'suspend' | 'reactivate'): string =>
    `/organizations/${enc(o)}/members/${enc(memberId)}/${action}`,
  organizationMember: (o: string, memberId: string): string => `/organizations/${enc(o)}/members/${enc(memberId)}`,
  organizationWorkspaces: (o: string): string => `/organizations/${enc(o)}/workspaces`,
  teamAction: (teamId: string, action: 'archive' | 'restore'): string => `/teams/${enc(teamId)}/${action}`,
  teamMembers: (teamId: string): string => `/teams/${enc(teamId)}/members`,
  /** Team routes take the TeamMember row id, not a user id. */
  teamMember: (teamId: string, teamMemberId: string): string => `/teams/${enc(teamId)}/members/${enc(teamMemberId)}`,
  teamMemberRole: (teamId: string, teamMemberId: string): string => `/teams/${enc(teamId)}/members/${enc(teamMemberId)}/role`,
  workspaceDepartmentStats: (w: string): string => `/workspaces/${enc(w)}/departments/summary-stats`,
  departmentAction: (departmentId: string, action: 'archive' | 'restore' | 'manager'): string => `/departments/${enc(departmentId)}/${action}`,
  departmentMember: (departmentId: string, userId: string): string => `/departments/${enc(departmentId)}/members/${enc(userId)}`,
  departmentMemberRole: (departmentId: string, userId: string): string => `/departments/${enc(departmentId)}/members/${enc(userId)}/role`,
  departmentRead: (departmentId: string, what: 'tasks' | 'reports' | 'activity' | 'structure'): string => `/departments/${enc(departmentId)}/${what}`,
  // ---- Repo unit 13
  notificationAction: (id: string, action: 'read' | 'unread' | 'archive' | 'restore' | 'snooze' | 'acknowledge' | 'open'): string => `/notifications/${enc(id)}/${action}`,
  notificationMute: (id: string): string => `/notifications/mutes/${enc(id)}`,
  notificationDevice: (id: string): string => `/notifications/devices/${enc(id)}`,
  pushSubscription: (id: string): string => `/push/subscriptions/${enc(id)}`,
  announcementDismiss: (id: string): string => `/me/announcements/${enc(id)}/dismiss`,
  // ---- Repo unit 14
  meWorkspacePreference: (w: string): string => `/me/workspaces/${enc(w)}/preference`,
  workspaceViews: (w: string): string => `/workspaces/${enc(w)}/views`,
  workspaceViewsReorder: (w: string): string => `/workspaces/${enc(w)}/views/reorder`,
  workspaceViewPreset: (w: string, presetKey: string): string => `/workspaces/${enc(w)}/views/preset/${enc(presetKey)}`,
  savedView: (viewId: string): string => `/views/${enc(viewId)}`,
  savedViewSub: (viewId: string, sub: 'duplicate' | 'tasks'): string => `/views/${enc(viewId)}/${sub}`,
  taskTablePreferences: (w: string): string => `/workspaces/${enc(w)}/task-table-preferences`,
  workspaceDashboardPart: (w: string, part: 'overview' | 'catalog' | 'widgets/catalog' | 'layout' | 'layout/reset' | 'action-center' | 'action-center/restore' | 'telemetry' | 'resolve'): string =>
    `/workspaces/${enc(w)}/dashboards/${part}`,
  actionCenterItem: (w: string, actionKey: string, action: 'snooze' | 'dismiss'): string => `/workspaces/${enc(w)}/dashboards/action-center/${enc(actionKey)}/${action}`,
  dashboard: (dashboardId: string): string => `/dashboards/${enc(dashboardId)}`,
  dashboardWidgets: (dashboardId: string): string => `/dashboards/${enc(dashboardId)}/widgets`,
  dashboardWidget: (widgetId: string): string => `/dashboard-widgets/${enc(widgetId)}`,
  workspaceActivity: (w: string): string => `/workspaces/${enc(w)}/activity`,
  workspaceActivityPart: (w: string, part: 'counts' | 'export'): string => `/workspaces/${enc(w)}/activity/${part}`,
  workspaceActivityItem: (w: string, activityId: string): string => `/workspaces/${enc(w)}/activity/${enc(activityId)}`,
  workspaceInsights: (w: string): string => `/workspaces/${enc(w)}/analytics/insights`,
  // ---- HRMS module
  workspaceHrmsStatus: (w: string): string => `/workspaces/${enc(w)}/hrms/status`,
  workspaceHrmsDashboard: (w: string): string => `/workspaces/${enc(w)}/hrms/dashboard`,
  workspaceHrmsEmployees: (w: string): string => `/workspaces/${enc(w)}/hrms/employees`,
  workspaceHrmsEmployee: (w: string, employeeId: string): string => `/workspaces/${enc(w)}/hrms/employees/${enc(employeeId)}`,
  workspaceHrmsEmployeeAttendanceSummary: (w: string, employeeId: string): string =>
    `/workspaces/${enc(w)}/hrms/employees/${enc(employeeId)}/attendance-summary`,
  workspaceHrmsOrgChart: (w: string): string => `/workspaces/${enc(w)}/hrms/org/chart`,
  workspaceHrmsDocuments: (w: string): string => `/workspaces/${enc(w)}/hrms/documents`,
  workspaceHrmsDocumentAcknowledge: (w: string, documentId: string): string => `/workspaces/${enc(w)}/hrms/documents/${enc(documentId)}/acknowledge`,
  workspaceHrmsLeaveDashboard: (w: string): string => `/workspaces/${enc(w)}/hrms/leave/dashboard`,
  workspaceHrmsLeaveRequests: (w: string): string => `/workspaces/${enc(w)}/hrms/leave/requests`,
  workspaceHrmsLeaveDecision: (w: string, id: string, action: 'approve' | 'reject' | 'cancel'): string =>
    `/workspaces/${enc(w)}/hrms/leave/requests/${enc(id)}/${action}`,
  workspaceHrmsRoster: (w: string): string => `/workspaces/${enc(w)}/hrms/roster`,
  workspaceHrmsRosterAcknowledge: (w: string): string => `/workspaces/${enc(w)}/hrms/roster/acknowledge`,
  workspaceHrmsWorkforceRequests: (w: string): string => `/workspaces/${enc(w)}/hrms/workforce-requests`,
  workspaceHrmsWorkforceDecision: (w: string, id: string, action: 'approve' | 'reject'): string =>
    `/workspaces/${enc(w)}/hrms/workforce-requests/${enc(id)}/${action}`,
  workspaceHrmsWorkforcePeerRespond: (w: string, id: string): string =>
    `/workspaces/${enc(w)}/hrms/workforce-requests/${enc(id)}/peer-respond`,
  workspaceHrmsWorkforceWithdraw: (w: string, id: string): string =>
    `/workspaces/${enc(w)}/hrms/workforce-requests/${enc(id)}/withdraw`,
  workspaceHrmsOpenShifts: (w: string): string => `/workspaces/${enc(w)}/hrms/scheduling/open-shifts`,
  workspaceHrmsOpenShiftClaim: (w: string, id: string): string =>
    `/workspaces/${enc(w)}/hrms/scheduling/open-shifts/${enc(id)}/claim`,
  workspaceHrmsAvailabilityMe: (w: string): string => `/workspaces/${enc(w)}/hrms/scheduling/availability/me`,
  workspaceHrmsSchedulingCoverage: (w: string): string => `/workspaces/${enc(w)}/hrms/scheduling/coverage`,
  workspaceHrmsSchedulingConflicts: (w: string): string => `/workspaces/${enc(w)}/hrms/scheduling/conflicts`,
  workspaceHrmsHolidays: (w: string): string => `/workspaces/${enc(w)}/hrms/holiday-calendars`,
  workspaceHrmsPolicies: (w: string): string => `/workspaces/${enc(w)}/hrms/policies`,
  workspaceHrmsPolicy: (w: string, policyId: string): string =>
    `/workspaces/${enc(w)}/hrms/policies/${enc(policyId)}`,
  workspaceHrmsPolicyAcknowledge: (w: string, policyId: string): string =>
    `/workspaces/${enc(w)}/hrms/policies/${enc(policyId)}/acknowledge`,
  workspaceHrmsPayrollDashboard: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/dashboard`,
  workspaceHrmsPayslips: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/payslips`,
  workspaceHrmsPayslip: (w: string, payslipId: string): string =>
    `/workspaces/${enc(w)}/hrms/payroll/payslips/${enc(payslipId)}`,
  workspaceHrmsPayslipPdf: (w: string, payslipId: string): string =>
    `/workspaces/${enc(w)}/hrms/payroll/payslips/${enc(payslipId)}/pdf`,
  workspaceHrmsExpenseCategories: (w: string): string =>
    `/workspaces/${enc(w)}/hrms/payroll/expense-categories`,
  workspaceHrmsExpenses: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/expenses`,
  workspaceHrmsExpenseDecide: (w: string, claimId: string): string =>
    `/workspaces/${enc(w)}/hrms/payroll/expenses/${enc(claimId)}/decide`,
  workspaceHrmsLoans: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/loans`,
  workspaceHrmsBenefits: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/benefits`,
  workspaceHrmsOnboardingPlans: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/onboarding/plans`,
  workspaceHrmsOnboardingTask: (w: string, taskId: string): string =>
    `/workspaces/${enc(w)}/hrms/lifecycle/onboarding/tasks/${enc(taskId)}`,
  workspaceHrmsGoals: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/performance/goals`,
  workspaceHrmsReviews: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/performance/reviews`,
  workspaceHrmsReviewSelf: (w: string, reviewId: string): string =>
    `/workspaces/${enc(w)}/hrms/lifecycle/performance/reviews/${enc(reviewId)}/self`,
  workspaceHrmsReviewAck: (w: string, reviewId: string): string =>
    `/workspaces/${enc(w)}/hrms/lifecycle/performance/reviews/${enc(reviewId)}/acknowledge`,
  workspaceHrmsLearningPrograms: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/learning/programs`,
  workspaceHrmsLearningEnrollment: (w: string, enrollmentId: string): string =>
    `/workspaces/${enc(w)}/hrms/lifecycle/learning/enrollments/${enc(enrollmentId)}`,
  workspaceHrmsCertifications: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/learning/certifications`,
  workspaceHrmsAssets: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/assets`,
  workspaceHrmsAssetAck: (w: string, assignmentId: string): string =>
    `/workspaces/${enc(w)}/hrms/lifecycle/assets/assignments/${enc(assignmentId)}/acknowledge`,
  workspaceHrmsHelpdeskTickets: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/helpdesk/tickets`,
  workspaceHrmsGrievances: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/grievances`,
  workspaceHrmsOffboarding: (w: string): string => `/workspaces/${enc(w)}/hrms/lifecycle/offboarding/cases`,
  workspaceHrmsMePortal: (w: string): string => `/workspaces/${enc(w)}/hrms/me/portal`,
  workspaceHrmsMeCorrections: (w: string): string => `/workspaces/${enc(w)}/hrms/me/correction-requests`,
  workspaceHrmsCorrectionRequests: (w: string): string => `/workspaces/${enc(w)}/hrms/correction-requests`,
  workspaceHrmsTaxDeclarations: (w: string): string => `/workspaces/${enc(w)}/hrms/tax-declarations`,
  workspaceHrmsManagerHub: (w: string): string => `/workspaces/${enc(w)}/hrms/manager/hub`,
  workspaceHrmsManagerTransfers: (w: string): string => `/workspaces/${enc(w)}/hrms/manager/transfer-requests`,
  workspaceHrmsAnalyticsDashboard: (w: string): string => `/workspaces/${enc(w)}/hrms/analytics/dashboard`,
  workspaceHrmsAnalyticsReport: (w: string): string => `/workspaces/${enc(w)}/hrms/analytics/report`,
  workspaceHrmsAutomationOverview: (w: string): string => `/workspaces/${enc(w)}/hrms/automation/overview`,
  workspaceHrmsAutomationRunSweep: (w: string): string => `/workspaces/${enc(w)}/hrms/automation/run-sweep`,
  workspaceHrmsAttendancePeriods: (w: string): string => `/workspaces/${enc(w)}/hrms/attendance-periods`,
  workspaceHrmsAttendancePeriod: (w: string, periodKey: string): string =>
    `/workspaces/${enc(w)}/hrms/attendance-periods/${enc(periodKey)}`,
  workspaceHrmsEmployeesSyncWorkspace: (w: string): string => `/workspaces/${enc(w)}/hrms/employees/sync-workspace`,
  workspaceHrmsLeaveConflicts: (w: string): string => `/workspaces/${enc(w)}/hrms/leave/conflicts`,
  workspaceHrmsLeaveConflictResolve: (w: string): string => `/workspaces/${enc(w)}/hrms/leave/conflicts/resolve`,
  workspaceHrmsCompOffLedger: (w: string): string => `/workspaces/${enc(w)}/hrms/leave/comp-off/ledger`,
  workspaceHrmsAnalyticsUtilization: (w: string): string => `/workspaces/${enc(w)}/hrms/analytics/attendance-utilization`,
  workspaceHrmsPayrollReadiness: (w: string): string => `/workspaces/${enc(w)}/hrms/payroll/readiness`,
  // ---- My Workplace (Employee Self-Service)
  workspaceMyWorkplaceOverview: (w: string): string => `/workspaces/${enc(w)}/my-workplace/overview`,
  workspaceMyWorkplaceConfig: (w: string): string => `/workspaces/${enc(w)}/my-workplace/config`,
  workspaceMyWorkplaceProfile: (w: string): string => `/workspaces/${enc(w)}/my-workplace/profile`,
  workspaceMyWorkplaceProfileCorrections: (w: string): string =>
    `/workspaces/${enc(w)}/my-workplace/profile/correction-requests`,
  workspaceMyWorkplaceAttendance: (w: string): string => `/workspaces/${enc(w)}/my-workplace/attendance`,
  workspaceMyWorkplaceAttendanceCorrections: (w: string): string =>
    `/workspaces/${enc(w)}/my-workplace/attendance/corrections`,
  workspaceMyWorkplaceShifts: (w: string): string => `/workspaces/${enc(w)}/my-workplace/shifts`,
  workspaceMyWorkplaceHolidays: (w: string): string => `/workspaces/${enc(w)}/my-workplace/holidays`,
  workspaceMyWorkplaceLeave: (w: string): string => `/workspaces/${enc(w)}/my-workplace/leave`,
  workspaceMyWorkplaceLeaveCancel: (w: string, leaveId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/leave/${enc(leaveId)}/cancel`,
  workspaceMyWorkplacePayslips: (w: string): string => `/workspaces/${enc(w)}/my-workplace/payslips`,
  workspaceMyWorkplacePayslipDetail: (w: string, payslipId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/payslips/${enc(payslipId)}`,
  workspaceMyWorkplacePayslipPdf: (w: string, payslipId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/payslips/${enc(payslipId)}/pdf`,
  workspaceMyWorkplaceTaxDeclarations: (w: string): string =>
    `/workspaces/${enc(w)}/my-workplace/tax-declarations`,
  workspaceMyWorkplaceExpenses: (w: string): string => `/workspaces/${enc(w)}/my-workplace/expenses`,
  workspaceMyWorkplaceAssets: (w: string): string => `/workspaces/${enc(w)}/my-workplace/assets`,
  workspaceMyWorkplaceAssetAck: (w: string, assignmentId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/assets/${enc(assignmentId)}/acknowledge`,
  workspaceMyWorkplaceDocuments: (w: string): string => `/workspaces/${enc(w)}/my-workplace/documents`,
  workspaceMyWorkplaceDocumentAck: (w: string, documentId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/documents/${enc(documentId)}/acknowledge`,
  workspaceMyWorkplacePolicies: (w: string): string => `/workspaces/${enc(w)}/my-workplace/policies`,
  workspaceMyWorkplacePolicyAck: (w: string, policyId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/policies/${enc(policyId)}/acknowledge`,
  workspaceMyWorkplaceHelpdesk: (w: string): string => `/workspaces/${enc(w)}/my-workplace/helpdesk`,
  workspaceMyWorkplaceHelpdeskReply: (w: string, ticketId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/helpdesk/${enc(ticketId)}/reply`,
  workspaceMyWorkplaceGrievances: (w: string): string => `/workspaces/${enc(w)}/my-workplace/grievances`,
  workspaceMyWorkplaceOnboarding: (w: string): string => `/workspaces/${enc(w)}/my-workplace/onboarding`,
  workspaceMyWorkplaceOnboardingTaskComplete: (w: string, taskId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/onboarding/tasks/${enc(taskId)}/complete`,
  workspaceMyWorkplaceTraining: (w: string): string => `/workspaces/${enc(w)}/my-workplace/training`,
  workspaceMyWorkplaceTrainingProgress: (w: string, enrollmentId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/training/enrollments/${enc(enrollmentId)}/progress`,
  workspaceMyWorkplaceTrainingSkills: (w: string): string =>
    `/workspaces/${enc(w)}/my-workplace/training/skills`,
  workspaceMyWorkplaceRequests: (w: string): string => `/workspaces/${enc(w)}/my-workplace/requests`,
  workspaceMyWorkplaceWorkforceRequest: (w: string): string =>
    `/workspaces/${enc(w)}/my-workplace/requests/workforce`,
  workspaceMyWorkplaceWorkforceWithdraw: (w: string, requestId: string): string =>
    `/workspaces/${enc(w)}/my-workplace/requests/workforce/${enc(requestId)}/withdraw`,
  workspaceMyWorkplaceReports: (w: string): string => `/workspaces/${enc(w)}/my-workplace/reports`,
} as const;
