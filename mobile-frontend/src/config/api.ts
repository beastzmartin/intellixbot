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
  API_PATHS.AUTH_GOOGLE_NATIVE,
  API_PATHS.AUTH_GOOGLE_LINK_CHALLENGE,
  API_PATHS.AUTH_GOOGLE_LINK_CONFIRM,
  API_PATHS.AUTH_REFRESH,
]);

/** Parameterised paths. Scope travels only in the path, as the contract declares. */
export const apiPaths = {
  authSession: (sessionId: string): string => `/auth/sessions/${enc(sessionId)}`,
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

  // Part 8 — Automations
  workspaceAutomations: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/automations`,
  automation: (automationId: string): string => `/automations/${enc(automationId)}`,
  automationActivate: (automationId: string): string =>
    `/automations/${enc(automationId)}/activate`,
  automationPause: (automationId: string): string => `/automations/${enc(automationId)}/pause`,
  automationArchive: (automationId: string): string => `/automations/${enc(automationId)}/archive`,
  automationSimulate: (): string => '/automations/simulate',
  automationExecutions: (automationId: string): string =>
    `/automations/${enc(automationId)}/executions`,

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
  workspaceAiGenerate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/generate`,
  workspaceAiRewrite: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/rewrite`,
  workspaceAiSummarize: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/summarize`,
  workspaceAiTranslate: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/translate`,
  workspaceAiUsage: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/ai/usage`,
  workspaceAiBilling: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/ai/billing`,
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

  // Part 9 — Attendance & leave (hr.controller.ts)
  workspaceAttendance: (workspaceId: string): string => `/workspaces/${enc(workspaceId)}/attendance`,
  workspaceAttendanceCheckIn: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/check-in`,
  workspaceAttendanceCheckOut: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/attendance/check-out`,
  workspaceLeaveRequests: (workspaceId: string): string =>
    `/workspaces/${enc(workspaceId)}/leave-requests`,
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
  taskCompletionProof: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proof`,
  taskCompletionProofs: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proofs`,
  taskCompletionProofReview: (taskId: string): string => `/tasks/${enc(taskId)}/completion-proofs/review`,
  taskLocationVerify: (taskId: string): string => `/tasks/${enc(taskId)}/location/verify`,
  taskLocationException: (taskId: string): string => `/tasks/${enc(taskId)}/location/exception`,
  taskLocationExceptionReview: (taskId: string): string => `/tasks/${enc(taskId)}/location/exception/review`,
  taskLocationVerifications: (taskId: string): string => `/tasks/${enc(taskId)}/location/verifications`,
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
} as const;
