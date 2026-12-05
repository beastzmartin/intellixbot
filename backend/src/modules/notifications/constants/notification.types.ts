export type NotificationChannelType =
  | 'IN_APP'
  | 'EMAIL'
  | 'WHATSAPP'
  | 'WEB_PUSH'
  | 'MOBILE_PUSH';

export const ALL_NOTIFICATION_CHANNELS: NotificationChannelType[] = [
  'IN_APP',
  'EMAIL',
  'WHATSAPP',
  'WEB_PUSH',
  'MOBILE_PUSH',
];

export type NotificationPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';

export type NotificationClassification = 'MANDATORY' | 'OPTIONAL';

export type NotificationRecipientType =
  | 'TASK_ASSIGNEE'
  | 'TASK_CREATOR'
  | 'TASK_OWNER'
  | 'ASSIGNED_APPROVER'
  | 'TASK_VERIFIER'
  | 'TASK_WATCHERS'
  | 'REPORTING_MANAGER'
  | 'DEPARTMENT_MANAGER'
  | 'DEPARTMENT_MEMBERS'
  | 'PROJECT_OWNER'
  | 'PROJECT_MANAGER'
  | 'PROJECT_MEMBERS'
  | 'WORKSPACE_OWNER'
  | 'WORKSPACE_ADMINS'
  | 'MENTIONED_USERS'
  | 'SELECTED_EMPLOYEES'
  | 'SPECIFIC_ROLES'
  | 'ACTOR'
  | 'TARGET_USER'
  // Engine V2 audience selectors
  | 'ALL_WORKSPACE_MEMBERS'
  | 'SELECTED_TEAMS'
  | 'TEAM_LEADERS'
  | 'SELECTED_DEPARTMENTS'
  | 'DEPARTMENT_HEADS'
  | 'SKIP_LEVEL_MANAGER'
  | 'DIRECT_REPORTS'
  | 'INDIRECT_REPORTS'
  | 'PERMISSION_GROUP'
  | 'CLIENT_CONTACTS';

export const ALL_RECIPIENT_TYPES: Array<{ key: NotificationRecipientType; label: string; description: string }> = [
  { key: 'TASK_ASSIGNEE', label: 'Task Assignee(s)', description: 'Users currently assigned to the task' },
  { key: 'TASK_CREATOR', label: 'Task Creator', description: 'User who originally created the task' },
  { key: 'TASK_OWNER', label: 'Task Owner', description: 'Designated owner of the task' },
  { key: 'ASSIGNED_APPROVER', label: 'Assigned Approver(s)', description: 'Current stage approvers on approval requests' },
  { key: 'TASK_VERIFIER', label: 'Task Verifier(s)', description: 'Reviewers assigned for checklist/proof verification' },
  { key: 'TASK_WATCHERS', label: 'Task Watchers', description: 'Users watching or following the task' },
  { key: 'REPORTING_MANAGER', label: 'Reporting Manager', description: 'Direct reporting manager of assignee or target user' },
  { key: 'DEPARTMENT_MANAGER', label: 'Department Manager', description: 'Head/manager of the linked department' },
  { key: 'DEPARTMENT_MEMBERS', label: 'Department Members', description: 'Active members of the linked department' },
  { key: 'PROJECT_OWNER', label: 'Project Owner', description: 'Owner of the parent project' },
  { key: 'PROJECT_MANAGER', label: 'Project Manager(s)', description: 'Managers assigned to the project' },
  { key: 'PROJECT_MEMBERS', label: 'Project Members', description: 'All active internal members of the project' },
  { key: 'WORKSPACE_OWNER', label: 'Workspace Owner', description: 'Supreme owner of the workspace' },
  { key: 'WORKSPACE_ADMINS', label: 'Workspace Admins', description: 'Active workspace administrators' },
  { key: 'MENTIONED_USERS', label: 'Mentioned Users', description: 'Users explicitly @mentioned in comments or notes' },
  { key: 'SELECTED_EMPLOYEES', label: 'Specific Selected Employees', description: 'Explicitly chosen workspace members' },
  { key: 'SPECIFIC_ROLES', label: 'Specific Roles', description: 'All active members holding selected workspace roles' },
  { key: 'TARGET_USER', label: 'Subject / Affected User', description: 'Direct recipient user of the event (e.g. invited user, requester)' },
  { key: 'ALL_WORKSPACE_MEMBERS', label: 'All workspace members', description: 'Every active internal member of the workspace' },
  { key: 'SELECTED_TEAMS', label: 'Selected teams', description: 'Members of the teams chosen in the audience' },
  { key: 'TEAM_LEADERS', label: 'Team leaders', description: 'Leaders of the chosen teams, or of the teams the affected people belong to' },
  { key: 'SELECTED_DEPARTMENTS', label: 'Selected departments', description: 'Members of the chosen departments, optionally with their sub-departments' },
  { key: 'DEPARTMENT_HEADS', label: 'Department heads', description: 'Heads and managers of the chosen or related departments' },
  { key: 'SKIP_LEVEL_MANAGER', label: 'Skip-level manager', description: "The reporting manager's own manager" },
  { key: 'DIRECT_REPORTS', label: 'Direct reports', description: 'People who report directly to the affected user' },
  { key: 'INDIRECT_REPORTS', label: 'Indirect reports', description: 'Everyone further down the affected user\'s reporting line' },
  { key: 'PERMISSION_GROUP', label: 'People with a permission', description: 'Active members holding any of the chosen permissions' },
  { key: 'CLIENT_CONTACTS', label: 'Client contacts', description: 'Authorized client contacts on the project (client-facing events only)' },
];

/** Recipient types that need an audience selection (teams, departments, permissions). */
export const SELECTOR_RECIPIENT_TYPES: NotificationRecipientType[] = [
  'SELECTED_TEAMS',
  'SELECTED_DEPARTMENTS',
  'PERMISSION_GROUP',
];

export type DeliveryStatus =
  | 'PENDING'
  | 'SCHEDULED'
  | 'PROCESSING'
  | 'ACCEPTED'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'RETRYING'
  | 'CANCELLED'
  | 'SUPPRESSED'
  | 'EXPIRED';

export const CHANNEL_SUPPORTED_STATUSES: Record<NotificationChannelType, DeliveryStatus[]> = {
  IN_APP: ['PENDING', 'SCHEDULED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'CANCELLED', 'SUPPRESSED'],
  EMAIL: ['PENDING', 'SCHEDULED', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'FAILED', 'RETRYING', 'CANCELLED', 'SUPPRESSED', 'EXPIRED'],
  WHATSAPP: ['PENDING', 'SCHEDULED', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'RETRYING', 'CANCELLED', 'SUPPRESSED', 'EXPIRED'],
  WEB_PUSH: ['PENDING', 'SCHEDULED', 'PROCESSING', 'SENT', 'FAILED', 'RETRYING', 'CANCELLED', 'SUPPRESSED', 'EXPIRED'],
  MOBILE_PUSH: ['PENDING', 'SCHEDULED', 'PROCESSING', 'ACCEPTED', 'SENT', 'DELIVERED', 'FAILED', 'RETRYING', 'CANCELLED', 'SUPPRESSED', 'EXPIRED'],
};

export type DeliveryRoutingMode = 'ALL_SELECTED' | 'PRIMARY_ONLY' | 'PRIMARY_WITH_FAILOVER';

export interface NotificationEventDescriptor {
  eventKey: string;
  displayName: string;
  description: string;
  module:
    | 'TASKS'
    | 'APPROVALS'
    | 'PROJECTS'
    | 'DEPARTMENTS_EMPLOYEES'
    | 'IDEAS'
    | 'REPORTS'
    | 'WORKSPACE_ACCOUNT'
    | string;
  category: string;
  defaultPriority: NotificationPriority;
  availableChannels: NotificationChannelType[];
  defaultChannels: NotificationChannelType[];
  defaultRecipients: NotificationRecipientType[];
  availableVariables: string[];
  classification: NotificationClassification;
  defaultEnabled: boolean;
  isPlatformMandatory?: boolean;
  isImplemented?: boolean;
  supportedOptions: {
    supportsDelay?: boolean;
    supportsDigest?: boolean;
    supportsRules?: boolean;
    supportsEscalation?: boolean;
    supportsSelfSuppression?: boolean;
    supportsQuietHoursBypass?: boolean;
  };
  defaultTitleTemplate: string;
  defaultBodyTemplate: string;
  defaultEmailSubject: string;
  defaultDeepLink: string;
}

export interface NotificationDispatchContext {
  eventKey: string;
  eventId?: string;
  correlationId?: string;
  workspaceId?: string | null;
  organizationId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  resourceType: string;
  resourceId: string;
  occurrenceKey?: string;
  priority?: NotificationPriority;
  recipientUserIds?: string[];
  mentionedUserIds?: string[];
  targetUserId?: string | null;
  recipientEmail?: string | null;
  recipientPhone?: string | null;
  departmentId?: string | null;
  projectId?: string | null;
  variables?: Record<string, string | number | boolean | null | undefined>;
  metadata?: Record<string, any>;
  isMandatory?: boolean;
  suppressSelf?: boolean;
  bypassQuietHours?: boolean;
  allowExternalBypass?: boolean;
  /** Engine V2: the in-app notification asks the recipient to acknowledge it. */
  requiresAck?: boolean;
}
