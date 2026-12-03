/**
 * Data Visibility Scopes ordered from lowest to highest privilege.
 */
export enum PermissionScope {
  NO_ACCESS = 'NO_ACCESS',
  OWN = 'OWN',
  ASSIGNED = 'ASSIGNED',
  TEAM = 'TEAM',
  DEPARTMENT = 'DEPARTMENT',
  SELECTED_PROJECTS = 'SELECTED_PROJECTS',
  ALL = 'ALL',
}

export const PERMISSION_SCOPE_RANK: Record<PermissionScope, number> = {
  [PermissionScope.NO_ACCESS]: 0,
  [PermissionScope.OWN]: 1,
  [PermissionScope.ASSIGNED]: 2,
  [PermissionScope.TEAM]: 3,
  [PermissionScope.DEPARTMENT]: 4,
  [PermissionScope.SELECTED_PROJECTS]: 5,
  [PermissionScope.ALL]: 6,
};

/**
 * Stable, granular permission keys for the entire platform.
 * Namespaced by domain and resource.
 */
export enum PermissionKey {
  // Phase 8 Permissions
  AUTOMATION_MANAGE = 'automation.manage',
  AUTOMATION_READ = 'automation.read',
  APPROVAL_MANAGE = 'approval.manage',
  APPROVAL_READ = 'approval.read',
  APPROVAL_SUBMIT = 'approval.submit',
  APPROVAL_DECIDE = 'approval.decide',
  APPROVAL_EXPORT = 'approval.export',
  APPROVAL_VIEW_DEPARTMENT = 'approval.view_department',
  APPROVAL_VIEW_ALL = 'approval.view_all',
  APPROVAL_BULK = 'approval.bulk',
  APPROVAL_DELEGATE = 'approval.delegate',
  APPROVAL_REASSIGN = 'approval.reassign',
  APPROVAL_ESCALATE = 'approval.escalate',
  APPROVAL_OVERRIDE = 'approval.override',
  APPROVAL_CANCEL = 'approval.cancel',
  APPROVAL_RULE_CREATE = 'approval_rule.create',
  APPROVAL_RULE_EDIT = 'approval_rule.edit',
  APPROVAL_RULE_PUBLISH = 'approval_rule.publish',
  APPROVAL_RULE_ARCHIVE = 'approval_rule.archive',
  APPROVAL_REPORT_VIEW = 'approval_report.view',
  APPROVAL_REPORT_EXPORT = 'approval_report.export',
  APPROVAL_AUDIT_VIEW = 'approval_audit.view',
  ORG_HIERARCHY_MANAGE = 'org_hierarchy.manage',
  ANALYTICS_READ = 'analytics.read',
  WORKLOAD_READ = 'workload.read',
  DASHBOARD_MANAGE = 'dashboard.manage',
  REPORT_MANAGE = 'reports.manage',
  REPORT_READ = 'reports.read',

  // Dashboard
  DASHBOARD_VIEW = 'dashboard.view',

  // Organization Management
  ORGANIZATION_READ = 'organization.read',
  ORGANIZATION_UPDATE = 'organization.update',
  ORGANIZATION_ARCHIVE = 'organization.archive',
  ORGANIZATION_RESTORE = 'organization.restore',
  ORGANIZATION_DELETE = 'organization.delete',
  ORGANIZATION_TRANSFER_OWNERSHIP = 'organization.transfer_ownership',

  // Organization Memberships
  ORGANIZATION_MEMBERS_READ = 'organization.members.read',
  ORGANIZATION_MEMBERS_INVITE = 'organization.members.invite',
  ORGANIZATION_MEMBERS_REMOVE = 'organization.members.remove',
  ORGANIZATION_MEMBERS_SUSPEND = 'organization.members.suspend',
  ORGANIZATION_MEMBERS_MANAGE_ROLES = 'organization.members.manage_roles',

  // Organization Roles
  ORGANIZATION_ROLES_READ = 'organization.roles.read',
  ORGANIZATION_ROLES_CREATE = 'organization.roles.create',
  ORGANIZATION_ROLES_UPDATE = 'organization.roles.update',
  ORGANIZATION_ROLES_DELETE = 'organization.roles.delete',

  // Workspace Management
  WORKSPACE_CREATE = 'workspace.create',
  WORKSPACE_READ = 'workspace.read',
  WORKSPACE_UPDATE = 'workspace.update',
  WORKSPACE_ARCHIVE = 'workspace.archive',
  WORKSPACE_RESTORE = 'workspace.restore',
  WORKSPACE_DELETE = 'workspace.delete',
  WORKSPACE_TRANSFER_OWNERSHIP = 'workspace.transfer_ownership',

  // Workspace Memberships
  WORKSPACE_MEMBERS_READ = 'workspace.members.read',
  WORKSPACE_MEMBERS_INVITE = 'workspace.members.invite',
  WORKSPACE_MEMBERS_EDIT = 'workspace.members.edit',
  WORKSPACE_MEMBERS_REMOVE = 'workspace.members.remove',
  WORKSPACE_MEMBERS_SUSPEND = 'workspace.members.suspend',
  WORKSPACE_MEMBERS_DEACTIVATE = 'workspace.members.deactivate',
  WORKSPACE_MEMBERS_MANAGE_ROLES = 'workspace.members.manage_roles',

  // Workspace Roles & Permissions
  WORKSPACE_ROLES_READ = 'workspace.roles.read',
  WORKSPACE_ROLES_CREATE = 'workspace.roles.create',
  WORKSPACE_ROLES_UPDATE = 'workspace.roles.update',
  WORKSPACE_ROLES_DELETE = 'workspace.roles.delete',
  PERMISSIONS_MANAGE = 'permissions.manage',

  // Employees
  EMPLOYEES_VIEW = 'employees.view',
  EMPLOYEES_CREATE = 'employees.create',
  EMPLOYEES_EDIT = 'employees.edit',
  EMPLOYEES_DELETE = 'employees.delete',
  EMPLOYEES_MANAGE = 'employees.manage',
  EMPLOYEES_EXPORT = 'employees.export',

  // Teams
  TEAM_CREATE = 'team.create',
  TEAM_READ = 'team.read',
  TEAM_UPDATE = 'team.update',
  TEAM_ARCHIVE = 'team.archive',
  TEAM_RESTORE = 'team.restore',
  TEAM_DELETE = 'team.delete',
  TEAM_MEMBERS_MANAGE = 'team.members.manage',

  // Invitations
  INVITATION_CREATE = 'invitation.create',
  INVITATION_READ = 'invitation.read',
  INVITATION_EDIT = 'invitation.edit',
  INVITATION_RESEND = 'invitation.resend',
  INVITATION_REVOKE = 'invitation.revoke',
  INVITATION_IMPORT = 'invitation.import',

  // Projects
  PROJECT_CREATE = 'project.create',
  PROJECT_READ = 'project.read',
  PROJECT_UPDATE = 'project.update',
  PROJECT_ARCHIVE = 'project.archive',
  PROJECT_RESTORE = 'project.restore',
  PROJECT_DELETE = 'project.delete',
  PROJECT_MANAGE_MEMBERS = 'project.manage_members',
  PROJECT_MANAGE_MILESTONES = 'project.manage_milestones',
  PROJECT_VIEW_REPORTS = 'project.view_reports',
  PROJECT_MANAGE_SETTINGS = 'project.manage_settings',
  PROJECT_EXPORT = 'project.export',
  PROJECT_MANAGE_CLIENTS = 'project.manage_clients',
  PROJECT_REQUEST_CLIENT_APPROVAL = 'project.request_client_approval',

  // Clients
  CLIENT_READ = 'clients.read',
  CLIENT_CREATE = 'clients.create',
  CLIENT_UPDATE = 'clients.update',
  CLIENT_ARCHIVE = 'clients.archive',

  // Folders
  FOLDER_CREATE = 'folder.create',
  FOLDER_READ = 'folder.read',
  FOLDER_UPDATE = 'folder.update',
  FOLDER_DELETE = 'folder.delete',

  // Task Lists
  TASK_LIST_CREATE = 'task_list.create',
  TASK_LIST_READ = 'task_list.read',
  TASK_LIST_UPDATE = 'task_list.update',
  TASK_LIST_DELETE = 'task_list.delete',

  // Tasks & Subtasks
  TASK_CREATE = 'task.create',
  TASK_READ = 'task.read',
  TASK_UPDATE = 'task.update',
  TASK_DELETE = 'task.delete',
  TASK_ARCHIVE = 'task.archive',
  TASK_RESTORE = 'task.restore',
  TASK_MOVE = 'task.move',
  TASK_ASSIGN = 'task.assign',
  TASK_COMPLETE = 'task.complete',
  TASK_REOPEN = 'task.reopen',
  TASK_APPROVE = 'task.approve',
  TASK_EXPORT = 'task.export',

  // Checklists, Custom Fields, Dependencies, Labels
  CHECKLIST_MANAGE = 'checklist.manage',
  CHECKLIST_CONFIGURE = 'checklist.configure',
  CHECKLIST_COMPLETE = 'checklist.complete',
  CHECKLIST_SUBMIT_PROOF = 'checklist.submit_proof',
  CUSTOM_FIELD_VIEW = 'custom_field.view',
  CUSTOM_FIELD_CREATE = 'custom_field.create',
  CUSTOM_FIELD_UPDATE = 'custom_field.update',
  CUSTOM_FIELD_ARCHIVE = 'custom_field.archive',
  CUSTOM_FIELD_RESTORE = 'custom_field.restore',
  CUSTOM_FIELD_MANAGE = 'custom_field.manage',
  DEPENDENCY_MANAGE = 'dependency.manage',
  LABEL_CREATE = 'label.create',
  LABEL_MANAGE = 'label.manage',

  // Time Tracking
  TIME_TRACKING_CREATE = 'time_tracking.create',
  TIME_TRACKING_READ = 'time_tracking.read',
  TIME_TRACKING_MANAGE = 'time_tracking.manage',

  // Templates & Views
  TEMPLATE_MANAGE = 'template.manage',
  VIEW_MANAGE = 'view.manage',

  // Comments & Attachments
  COMMENT_CREATE = 'comment.create',
  COMMENT_READ = 'comment.read',
  COMMENT_DELETE = 'comment.delete',
  ATTACHMENT_CREATE = 'attachment.create',
  ATTACHMENT_READ = 'attachment.read',
  ATTACHMENT_DELETE = 'attachment.delete',

  // Departments
  DEPARTMENT_VIEW = 'departments.view',
  DEPARTMENT_CREATE = 'departments.create',
  DEPARTMENT_UPDATE = 'departments.update',
  DEPARTMENT_DELETE = 'departments.delete',
  DEPARTMENT_ARCHIVE = 'departments.archive',
  DEPARTMENT_MANAGE_MEMBERS = 'departments.manage_members',
  DEPARTMENT_MANAGE_MANAGERS = 'departments.manage_managers',
  DEPARTMENT_ASSIGN_TASKS = 'departments.assign_tasks',
  DEPARTMENT_VIEW_REPORTS = 'departments.view_reports',

  // Attendance
  ATTENDANCE_VIEW = 'attendance.view',
  ATTENDANCE_CREATE = 'attendance.create',
  ATTENDANCE_EDIT = 'attendance.edit',
  ATTENDANCE_APPROVE = 'attendance.approve',
  ATTENDANCE_REJECT = 'attendance.reject',
  ATTENDANCE_MANAGE = 'attendance.manage',
  ATTENDANCE_EXPORT = 'attendance.export',

  // Leave Management
  LEAVE_VIEW = 'leave.view',
  LEAVE_CREATE = 'leave.create',
  LEAVE_EDIT = 'leave.edit',
  LEAVE_APPROVE = 'leave.approve',
  LEAVE_REJECT = 'leave.reject',
  LEAVE_MANAGE = 'leave.manage',
  LEAVE_EXPORT = 'leave.export',

  // Calendar, Workload, Reports, Notifications
  CALENDAR_VIEW = 'calendar.view',
  CALENDAR_MANAGE = 'calendar.manage',
  WORKLOAD_VIEW = 'workload.view',
  WORKLOAD_MANAGE = 'workload.manage',
  REPORTS_VIEW = 'reports.view',
  REPORTS_CREATE = 'reports.create',
  REPORTS_EXPORT = 'reports.export',
  REPORTS_VIEW_OWN = 'reports.view_own',
  REPORTS_VIEW_EMPLOYEE = 'reports.view_employee',
  REPORTS_EXPORT_CSV = 'reports.export_csv',
  REPORTS_EXPORT_XLSX = 'reports.export_xlsx',
  REPORTS_EXPORT_PDF = 'reports.export_pdf',
  REPORTS_SHARE = 'reports.share',
  REPORTS_RENAME = 'reports.rename',
  REPORTS_REGENERATE = 'reports.regenerate',
  REPORTS_CANCEL = 'reports.cancel',
  REPORTS_RETRY = 'reports.retry',
  REPORTS_ARCHIVE = 'reports.archive',
  REPORTS_DELETE = 'reports.delete',
  REPORTS_MANAGE_TEMPLATES = 'reports.manage_templates',
  REPORTS_MANAGE_SETTINGS = 'reports.manage_settings',
  REPORTS_VIEW_AUDIT = 'reports.view_audit_logs',
  NOTIFICATIONS_VIEW = 'notifications.view',
  NOTIFICATIONS_MANAGE = 'notifications.manage',
  NOTIFICATIONS_RULES_MANAGE = 'notifications.rules.manage',
  NOTIFICATIONS_TEMPLATES_MANAGE = 'notifications.templates.manage',
  NOTIFICATIONS_LOGS_VIEW = 'notifications.logs.view',
  NOTIFICATIONS_RETRY = 'notifications.retry',

  // Billing
  BILLING_VIEW = 'billing.view',
  BILLING_MANAGE = 'billing.manage',

  // Audit Logs & Settings
  AUDIT_READ = 'audit.read',
  ACTIVITY_VIEW = 'activity.view',
  ARCHIVE_VIEW = 'archive.view',
  TRASH_VIEW = 'trash.view',
  WORKSPACES_VIEW = 'workspaces.view',
  AUDIT_EXPORT = 'audit.export',
  SETTINGS_READ = 'settings.read',
  SETTINGS_UPDATE = 'settings.update',
  SETTINGS_SECURITY = 'settings.security',

  // Task Settings Granular Permissions
  TASK_SETTINGS_VIEW = 'task_settings.view',
  TASK_SETTINGS_REMINDERS_MANAGE = 'task_settings.reminders.manage',
  TASK_SETTINGS_APPROVALS_MANAGE = 'task_settings.approvals.manage',
  TASK_SETTINGS_CHECKLISTS_MANAGE = 'task_settings.checklists.manage',
  CHECKLIST_REVIEW = 'checklist.review',
  TASK_SETTINGS_FILTERS_MANAGE = 'task_settings.filters.manage',
  TASK_SETTINGS_WORKLOAD_MANAGE = 'task_settings.workload.manage',
  TASK_SETTINGS_TIME_TRACKING_MANAGE = 'task_settings.time_tracking.manage',
  TIME_TRACKING_APPROVE = 'time_tracking.approve',
  TASK_SETTINGS_FIELDS_MANAGE = 'task_settings.fields.manage',

  // Ideas & Integrations
  IDEA_READ = 'idea.read',
  IDEA_CREATE = 'idea.create',
  IDEA_MANAGE = 'idea.manage',
  IDEA_SHARE = 'idea.share',
  IDEA_COLLABORATE = 'idea.collaborate',
  IDEA_SUGGEST = 'idea.suggest',
  IDEA_REVIEW = 'idea.review',
  IDEA_PROMOTE = 'idea.promote',
  IDEA_SCHEDULE = 'idea.schedule',
  IDEA_STAGES_MANAGE = 'idea.stages.manage',
  INTEGRATIONS_READ = 'integrations.read',
  INTEGRATIONS_MANAGE = 'integrations.manage',

  // Intellix AI Engine
  AI_USE = 'ai.use',
  AI_READ = 'ai.read',
  AI_MANAGE = 'ai.manage',
}

export type PermissionCategory =
  | 'DASHBOARD'
  | 'ORGANIZATION'
  | 'WORKSPACE'
  | 'TEAM'
  | 'DEPARTMENT'
  | 'CLIENT'
  | 'MEMBERSHIP'
  | 'EMPLOYEE'
  | 'ROLE'
  | 'INVITATION'
  | 'AUDIT'
  | 'SETTINGS'
  | 'BILLING'
  | 'PROJECT'
  | 'FOLDER'
  | 'TASK_LIST'
  | 'TASK'
  | 'CHECKLIST'
  | 'CUSTOM_FIELD'
  | 'DEPENDENCY'
  | 'TIME_TRACKING'
  | 'TEMPLATE'
  | 'VIEW'
  | 'COMMENT'
  | 'ATTACHMENT'
  | 'ATTENDANCE'
  | 'LEAVE'
  | 'CALENDAR'
  | 'WORKLOAD'
  | 'REPORTS'
  | 'NOTIFICATIONS'
  | 'APPROVAL'
  | 'IDEA'
  | 'INTEGRATIONS'
  | 'AI';

export interface PermissionDefinition {
  key: PermissionKey;
  name: string;
  description: string;
  category: PermissionCategory;
  module: string;
  action: string;
}

function def(
  key: PermissionKey,
  name: string,
  description: string,
  category: PermissionCategory,
  module: string,
  action: string,
): PermissionDefinition {
  return { key, name, description, category, module, action };
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  // Dashboard
  def(PermissionKey.DASHBOARD_VIEW, 'View Dashboard', 'Access workspace dashboard and metrics', 'DASHBOARD', 'Dashboard', 'View'),

  // Organization
  def(PermissionKey.ORGANIZATION_READ, 'View Organization', 'View organization profile, settings, and metadata', 'ORGANIZATION', 'Organization', 'View'),
  def(PermissionKey.ORGANIZATION_UPDATE, 'Update Organization', 'Update organization name, description, logo, and preferences', 'ORGANIZATION', 'Organization', 'Edit'),
  def(PermissionKey.ORGANIZATION_ARCHIVE, 'Archive Organization', 'Archive the organization and restrict new resource creation', 'ORGANIZATION', 'Organization', 'Archive'),
  def(PermissionKey.ORGANIZATION_RESTORE, 'Restore Organization', 'Restore an archived organization to active state', 'ORGANIZATION', 'Organization', 'Restore'),
  def(PermissionKey.ORGANIZATION_DELETE, 'Delete Organization', 'Permanently remove the organization and its resources', 'ORGANIZATION', 'Organization', 'Delete'),
  def(PermissionKey.ORGANIZATION_TRANSFER_OWNERSHIP, 'Transfer Organization Ownership', 'Transfer supreme organization ownership to another eligible member', 'ORGANIZATION', 'Organization', 'Manage'),

  // Organization Members
  def(PermissionKey.ORGANIZATION_MEMBERS_READ, 'View Organization Members', 'List organization members and statuses', 'MEMBERSHIP', 'Organization Members', 'View'),
  def(PermissionKey.ORGANIZATION_MEMBERS_INVITE, 'Invite Organization Members', 'Invite members to the organization', 'MEMBERSHIP', 'Organization Members', 'Invite'),
  def(PermissionKey.ORGANIZATION_MEMBERS_REMOVE, 'Remove Organization Members', 'Remove members from the organization', 'MEMBERSHIP', 'Organization Members', 'Delete'),
  def(PermissionKey.ORGANIZATION_MEMBERS_SUSPEND, 'Suspend Organization Members', 'Temporarily suspend access for organization members', 'MEMBERSHIP', 'Organization Members', 'Manage'),
  def(PermissionKey.ORGANIZATION_MEMBERS_MANAGE_ROLES, 'Manage Organization Member Roles', 'Reassign organization roles', 'MEMBERSHIP', 'Organization Members', 'Manage Permissions'),

  // Organization Roles
  def(PermissionKey.ORGANIZATION_ROLES_READ, 'View Organization Roles', 'View organization roles and permissions', 'ROLE', 'Roles & Permissions', 'View'),
  def(PermissionKey.ORGANIZATION_ROLES_CREATE, 'Create Organization Roles', 'Create custom organization roles', 'ROLE', 'Roles & Permissions', 'Create'),
  def(PermissionKey.ORGANIZATION_ROLES_UPDATE, 'Update Organization Roles', 'Edit custom organization roles', 'ROLE', 'Roles & Permissions', 'Edit'),
  def(PermissionKey.ORGANIZATION_ROLES_DELETE, 'Delete Organization Roles', 'Delete custom organization roles', 'ROLE', 'Roles & Permissions', 'Delete'),

  // Workspace
  def(PermissionKey.WORKSPACE_CREATE, 'Create Workspace', 'Create a new workspace', 'WORKSPACE', 'Workspaces', 'Create'),
  def(PermissionKey.WORKSPACE_READ, 'View Workspace', 'Access workspace content and overview', 'WORKSPACE', 'Workspaces', 'View'),
  def(PermissionKey.WORKSPACE_UPDATE, 'Update Workspace', 'Modify workspace metadata, branding, and settings', 'WORKSPACE', 'Workspaces', 'Edit'),
  def(PermissionKey.WORKSPACE_ARCHIVE, 'Archive Workspace', 'Archive workspace and make contents read-only', 'WORKSPACE', 'Workspaces', 'Archive'),
  def(PermissionKey.WORKSPACE_RESTORE, 'Restore Workspace', 'Restore an archived workspace', 'WORKSPACE', 'Workspaces', 'Restore'),
  def(PermissionKey.WORKSPACE_DELETE, 'Delete Workspace', 'Permanently delete a workspace', 'WORKSPACE', 'Workspaces', 'Delete'),
  def(PermissionKey.WORKSPACE_TRANSFER_OWNERSHIP, 'Transfer Workspace Ownership', 'Transfer workspace ownership to another active member', 'WORKSPACE', 'Workspaces', 'Manage'),

  // Workspace Members
  def(PermissionKey.WORKSPACE_MEMBERS_READ, 'View Members', 'View workspace members and directory', 'MEMBERSHIP', 'Members', 'View'),
  def(PermissionKey.WORKSPACE_MEMBERS_INVITE, 'Invite Members', 'Invite members to the workspace', 'MEMBERSHIP', 'Members', 'Invite'),
  def(PermissionKey.WORKSPACE_MEMBERS_EDIT, 'Edit Member Profiles', 'Update member department, designation, and reporting manager', 'MEMBERSHIP', 'Members', 'Edit'),
  def(PermissionKey.WORKSPACE_MEMBERS_REMOVE, 'Remove Members', 'Remove members from the workspace', 'MEMBERSHIP', 'Members', 'Delete'),
  def(PermissionKey.WORKSPACE_MEMBERS_SUSPEND, 'Suspend / Reactivate Members', 'Suspend or reactivate workspace member access', 'MEMBERSHIP', 'Members', 'Manage'),
  def(PermissionKey.WORKSPACE_MEMBERS_DEACTIVATE, 'Deactivate Members', 'Deactivate workspace member accounts', 'MEMBERSHIP', 'Members', 'Archive'),
  def(PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES, 'Manage Member Roles', 'Change workspace member roles within delegation authority', 'MEMBERSHIP', 'Members', 'Assign'),

  // Workspace Roles & Permissions
  def(PermissionKey.WORKSPACE_ROLES_READ, 'View Roles', 'View workspace roles and permission matrix', 'ROLE', 'Roles & Permissions', 'View'),
  def(PermissionKey.WORKSPACE_ROLES_CREATE, 'Create Roles', 'Create custom workspace roles', 'ROLE', 'Roles & Permissions', 'Create'),
  def(PermissionKey.WORKSPACE_ROLES_UPDATE, 'Edit Roles', 'Modify custom workspace roles', 'ROLE', 'Roles & Permissions', 'Edit'),
  def(PermissionKey.WORKSPACE_ROLES_DELETE, 'Delete Roles', 'Delete unused custom workspace roles', 'ROLE', 'Roles & Permissions', 'Delete'),
  def(PermissionKey.PERMISSIONS_MANAGE, 'Manage Permissions & Overrides', 'Configure role permissions and individual member overrides', 'ROLE', 'Roles & Permissions', 'Manage Permissions'),

  // Employees
  def(PermissionKey.EMPLOYEES_VIEW, 'View Employees', 'View employee profiles and hierarchy', 'EMPLOYEE', 'Employees', 'View'),
  def(PermissionKey.EMPLOYEES_CREATE, 'Create Employees', 'Create employee profiles', 'EMPLOYEE', 'Employees', 'Create'),
  def(PermissionKey.EMPLOYEES_EDIT, 'Edit Employees', 'Edit employee details, department, and designation', 'EMPLOYEE', 'Employees', 'Edit'),
  def(PermissionKey.EMPLOYEES_DELETE, 'Delete Employees', 'Archive or remove employee profiles', 'EMPLOYEE', 'Employees', 'Delete'),
  def(PermissionKey.EMPLOYEES_MANAGE, 'Manage Employees', 'Manage employee onboarding and HR settings', 'EMPLOYEE', 'Employees', 'Manage'),
  def(PermissionKey.EMPLOYEES_EXPORT, 'Export Employees', 'Export employee directory', 'EMPLOYEE', 'Employees', 'Export'),

  // Teams
  def(PermissionKey.TEAM_CREATE, 'Create Teams', 'Create teams within organization', 'TEAM', 'Teams', 'Create'),
  def(PermissionKey.TEAM_READ, 'View Teams', 'View teams', 'TEAM', 'Teams', 'View'),
  def(PermissionKey.TEAM_UPDATE, 'Update Teams', 'Update team details', 'TEAM', 'Teams', 'Edit'),
  def(PermissionKey.TEAM_ARCHIVE, 'Archive Teams', 'Archive teams', 'TEAM', 'Teams', 'Archive'),
  def(PermissionKey.TEAM_RESTORE, 'Restore Teams', 'Restore archived teams', 'TEAM', 'Teams', 'Restore'),
  def(PermissionKey.TEAM_DELETE, 'Delete Teams', 'Delete teams', 'TEAM', 'Teams', 'Delete'),
  def(PermissionKey.TEAM_MEMBERS_MANAGE, 'Manage Team Members', 'Manage team memberships', 'TEAM', 'Teams', 'Manage'),

  // Invitations
  def(PermissionKey.INVITATION_CREATE, 'Create Invitations', 'Send WhatsApp, email, or link invitations', 'INVITATION', 'Invitations', 'Invite'),
  def(PermissionKey.INVITATION_READ, 'View Invitations', 'View pending and historical invitations', 'INVITATION', 'Invitations', 'View'),
  def(PermissionKey.INVITATION_EDIT, 'Edit Invitations', 'Update pending invitation details before acceptance', 'INVITATION', 'Invitations', 'Edit'),
  def(PermissionKey.INVITATION_RESEND, 'Resend Invitations', 'Resend or extend expiration of invitations', 'INVITATION', 'Invitations', 'Manage'),
  def(PermissionKey.INVITATION_REVOKE, 'Revoke Invitations', 'Revoke pending invitations', 'INVITATION', 'Invitations', 'Delete'),
  def(PermissionKey.INVITATION_IMPORT, 'Bulk Import Invitations', 'Bulk invite members via CSV or multi-invite', 'INVITATION', 'Invitations', 'Import'),

  // Projects
  def(PermissionKey.PROJECT_CREATE, 'Create Projects', 'Create new projects', 'PROJECT', 'Projects', 'Create'),
  def(PermissionKey.PROJECT_READ, 'View Projects', 'View projects and progress', 'PROJECT', 'Projects', 'View'),
  def(PermissionKey.PROJECT_UPDATE, 'Edit Projects', 'Edit project metadata and dates', 'PROJECT', 'Projects', 'Edit'),
  def(PermissionKey.PROJECT_ARCHIVE, 'Archive Projects', 'Archive projects', 'PROJECT', 'Projects', 'Archive'),
  def(PermissionKey.PROJECT_RESTORE, 'Restore Projects', 'Restore archived projects', 'PROJECT', 'Projects', 'Restore'),
  def(PermissionKey.PROJECT_DELETE, 'Delete Projects', 'Delete projects', 'PROJECT', 'Projects', 'Delete'),
  def(PermissionKey.PROJECT_MANAGE_MEMBERS, 'Manage Project Members', 'Add or remove project members', 'PROJECT', 'Projects', 'Manage'),
  def(PermissionKey.PROJECT_MANAGE_MILESTONES, 'Manage Milestones', 'Create and manage milestones', 'PROJECT', 'Projects', 'Edit'),
  def(PermissionKey.PROJECT_VIEW_REPORTS, 'View Project Reports', 'View project analytics', 'PROJECT', 'Projects', 'View'),
  def(PermissionKey.PROJECT_MANAGE_SETTINGS, 'Manage Project Settings', 'Configure project visibility and rules', 'PROJECT', 'Projects', 'Manage'),
  def(PermissionKey.PROJECT_EXPORT, 'Export Projects', 'Export project data', 'PROJECT', 'Projects', 'Export'),
  def(PermissionKey.PROJECT_MANAGE_CLIENTS, 'Manage Project Clients', 'Invite, configure, suspend, or remove clients on projects', 'PROJECT', 'Projects', 'Manage'),
  def(PermissionKey.PROJECT_REQUEST_CLIENT_APPROVAL, 'Request Client Approval', 'Submit tasks, files, or milestones for client approval', 'PROJECT', 'Projects', 'Approve'),

  // Clients
  def(PermissionKey.CLIENT_READ, 'View Clients', 'View workspace clients and contact representatives', 'CLIENT', 'Clients', 'View'),
  def(PermissionKey.CLIENT_CREATE, 'Create Clients', 'Create workspace individual or company client records', 'CLIENT', 'Clients', 'Create'),
  def(PermissionKey.CLIENT_UPDATE, 'Edit Clients', 'Update client details, contacts, and internal notes', 'CLIENT', 'Clients', 'Edit'),
  def(PermissionKey.CLIENT_ARCHIVE, 'Archive Clients', 'Activate, deactivate, or archive workspace clients', 'CLIENT', 'Clients', 'Archive'),

  // Folders
  def(PermissionKey.FOLDER_CREATE, 'Create Folders', 'Create project folders', 'FOLDER', 'Projects', 'Create'),
  def(PermissionKey.FOLDER_READ, 'View Folders', 'View project folders', 'FOLDER', 'Projects', 'View'),
  def(PermissionKey.FOLDER_UPDATE, 'Update Folders', 'Edit project folders', 'FOLDER', 'Projects', 'Edit'),
  def(PermissionKey.FOLDER_DELETE, 'Delete Folders', 'Delete project folders', 'FOLDER', 'Projects', 'Delete'),

  // Task Lists
  def(PermissionKey.TASK_LIST_CREATE, 'Create Task Lists', 'Create task lists', 'TASK_LIST', 'Tasks', 'Create'),
  def(PermissionKey.TASK_LIST_READ, 'View Task Lists', 'View task lists', 'TASK_LIST', 'Tasks', 'View'),
  def(PermissionKey.TASK_LIST_UPDATE, 'Update Task Lists', 'Edit task lists', 'TASK_LIST', 'Tasks', 'Edit'),
  def(PermissionKey.TASK_LIST_DELETE, 'Delete Task Lists', 'Delete task lists', 'TASK_LIST', 'Tasks', 'Delete'),

  // Tasks & Subtasks
  def(PermissionKey.TASK_CREATE, 'Create Tasks', 'Create tasks and subtasks', 'TASK', 'Tasks', 'Create'),
  def(PermissionKey.TASK_READ, 'View Tasks', 'View task details and subtasks', 'TASK', 'Tasks', 'View'),
  def(PermissionKey.TASK_UPDATE, 'Edit Tasks', 'Edit task details and status', 'TASK', 'Tasks', 'Edit'),
  def(PermissionKey.TASK_DELETE, 'Delete Tasks', 'Trash or permanently delete tasks', 'TASK', 'Tasks', 'Delete'),
  def(PermissionKey.TASK_ARCHIVE, 'Archive Tasks', 'Archive tasks', 'TASK', 'Tasks', 'Archive'),
  def(PermissionKey.TASK_RESTORE, 'Restore Tasks', 'Restore archived or trashed tasks', 'TASK', 'Tasks', 'Restore'),
  def(PermissionKey.TASK_MOVE, 'Move Tasks', 'Move tasks between lists and projects', 'TASK', 'Tasks', 'Manage'),
  def(PermissionKey.TASK_ASSIGN, 'Assign Tasks', 'Assign tasks to members', 'TASK', 'Tasks', 'Assign'),
  def(PermissionKey.TASK_COMPLETE, 'Complete Tasks', 'Mark tasks completed', 'TASK', 'Tasks', 'Edit'),
  def(PermissionKey.TASK_REOPEN, 'Reopen Tasks', 'Reopen completed tasks', 'TASK', 'Tasks', 'Edit'),
  def(PermissionKey.TASK_APPROVE, 'Approve Tasks', 'Approve or reject tasks', 'TASK', 'Tasks', 'Approve'),
  def(PermissionKey.TASK_EXPORT, 'Export Tasks', 'Export tasks', 'TASK', 'Tasks', 'Export'),

  // Checklists, Labels, Custom Fields, Dependencies
  def(PermissionKey.CHECKLIST_MANAGE, 'Manage Checklists', 'Create, edit, configure, reorder, and delete checklists', 'CHECKLIST', 'Tasks', 'Manage'),
  def(PermissionKey.CHECKLIST_CONFIGURE, 'Configure Checklist Governance', 'Modify required items, delete mandatory checks, and change approval/proof rules', 'CHECKLIST', 'Tasks', 'Configure'),
  def(PermissionKey.CHECKLIST_COMPLETE, 'Complete Checklist Items', 'Check off assigned checklist items', 'CHECKLIST', 'Tasks', 'Edit'),
  def(PermissionKey.CHECKLIST_SUBMIT_PROOF, 'Submit Checklist Proof', 'Submit checklist proof evidence for verification or review', 'CHECKLIST', 'Tasks', 'Create'),
  def(PermissionKey.LABEL_CREATE, 'Create Labels', 'Create workspace labels', 'TASK', 'Tasks', 'Create'),
  def(PermissionKey.LABEL_MANAGE, 'Manage Labels', 'Edit and delete workspace labels', 'TASK', 'Tasks', 'Manage'),
  def(PermissionKey.CUSTOM_FIELD_VIEW, 'View Custom Fields', 'See the custom fields of the workspace', 'CUSTOM_FIELD', 'Tasks', 'View'),
  def(PermissionKey.CUSTOM_FIELD_CREATE, 'Create Custom Fields', 'Create and duplicate custom fields', 'CUSTOM_FIELD', 'Tasks', 'Create'),
  def(PermissionKey.CUSTOM_FIELD_UPDATE, 'Edit Custom Fields', 'Change and reorder custom fields', 'CUSTOM_FIELD', 'Tasks', 'Edit'),
  def(PermissionKey.CUSTOM_FIELD_ARCHIVE, 'Archive Custom Fields', 'Archive custom fields without losing task values', 'CUSTOM_FIELD', 'Tasks', 'Edit'),
  def(PermissionKey.CUSTOM_FIELD_RESTORE, 'Restore Custom Fields', 'Restore archived custom fields', 'CUSTOM_FIELD', 'Tasks', 'Restore'),
  def(PermissionKey.CUSTOM_FIELD_MANAGE, 'Manage Custom Fields', 'Full control of custom fields', 'CUSTOM_FIELD', 'Tasks', 'Manage'),
  def(PermissionKey.DEPENDENCY_MANAGE, 'Manage Dependencies', 'Create and remove task dependencies', 'DEPENDENCY', 'Tasks', 'Manage'),

  // Time Tracking
  def(PermissionKey.TIME_TRACKING_CREATE, 'Track Time', 'Start/stop timers and log time', 'TIME_TRACKING', 'Tasks', 'Create'),
  def(PermissionKey.TIME_TRACKING_READ, 'View Time Entries', 'View logged time entries', 'TIME_TRACKING', 'Tasks', 'View'),
  def(PermissionKey.TIME_TRACKING_MANAGE, 'Manage Time Entries', 'Edit or delete time entries', 'TIME_TRACKING', 'Tasks', 'Manage'),

  // Templates & Views
  def(PermissionKey.TEMPLATE_MANAGE, 'Manage Templates', 'Manage task and project templates', 'TEMPLATE', 'Projects', 'Manage'),
  def(PermissionKey.VIEW_MANAGE, 'Manage Saved Views', 'Create and share saved views', 'VIEW', 'Tasks', 'Manage'),

  // Comments & Attachments
  def(PermissionKey.COMMENT_CREATE, 'Add Comments', 'Post task comments and replies', 'COMMENT', 'Tasks', 'Create'),
  def(PermissionKey.COMMENT_READ, 'View Comments', 'View task comments', 'COMMENT', 'Tasks', 'View'),
  def(PermissionKey.COMMENT_DELETE, 'Delete Comments', 'Delete comments', 'COMMENT', 'Tasks', 'Delete'),
  def(PermissionKey.ATTACHMENT_CREATE, 'Upload Attachments', 'Upload file attachments', 'ATTACHMENT', 'Tasks', 'Create'),
  def(PermissionKey.ATTACHMENT_READ, 'View Attachments', 'Download and view attachments', 'ATTACHMENT', 'Tasks', 'View'),
  def(PermissionKey.ATTACHMENT_DELETE, 'Delete Attachments', 'Delete attachments', 'ATTACHMENT', 'Tasks', 'Delete'),

  // Departments
  def(PermissionKey.DEPARTMENT_VIEW, 'View Departments', 'View departments and members', 'DEPARTMENT', 'Departments', 'View'),
  def(PermissionKey.DEPARTMENT_CREATE, 'Create Departments', 'Create new departments', 'DEPARTMENT', 'Departments', 'Create'),
  def(PermissionKey.DEPARTMENT_UPDATE, 'Edit Departments', 'Edit department details', 'DEPARTMENT', 'Departments', 'Edit'),
  def(PermissionKey.DEPARTMENT_DELETE, 'Delete Departments', 'Delete departments', 'DEPARTMENT', 'Departments', 'Delete'),
  def(PermissionKey.DEPARTMENT_ARCHIVE, 'Archive Departments', 'Archive or restore departments', 'DEPARTMENT', 'Departments', 'Archive'),
  def(PermissionKey.DEPARTMENT_MANAGE_MEMBERS, 'Manage Department Members', 'Add or remove department members', 'DEPARTMENT', 'Departments', 'Manage'),
  def(PermissionKey.DEPARTMENT_MANAGE_MANAGERS, 'Manage Department Managers', 'Assign department heads and managers', 'DEPARTMENT', 'Departments', 'Assign'),
  def(PermissionKey.DEPARTMENT_ASSIGN_TASKS, 'Assign Department Tasks', 'Assign tasks to departments', 'DEPARTMENT', 'Departments', 'Assign'),
  def(PermissionKey.DEPARTMENT_VIEW_REPORTS, 'View Department Reports', 'View department analytics', 'DEPARTMENT', 'Departments', 'View'),

  // Attendance
  def(PermissionKey.ATTENDANCE_VIEW, 'View Attendance', 'View attendance logs', 'ATTENDANCE', 'Attendance', 'View'),
  def(PermissionKey.ATTENDANCE_CREATE, 'Mark Attendance', 'Check in / check out or log attendance', 'ATTENDANCE', 'Attendance', 'Create'),
  def(PermissionKey.ATTENDANCE_EDIT, 'Edit Attendance', 'Edit attendance records', 'ATTENDANCE', 'Attendance', 'Edit'),
  def(PermissionKey.ATTENDANCE_APPROVE, 'Approve Attendance', 'Approve attendance adjustments', 'ATTENDANCE', 'Attendance', 'Approve'),
  def(PermissionKey.ATTENDANCE_REJECT, 'Reject Attendance', 'Reject attendance adjustments', 'ATTENDANCE', 'Attendance', 'Reject'),
  def(PermissionKey.ATTENDANCE_MANAGE, 'Manage Attendance', 'Configure attendance rules and manage records', 'ATTENDANCE', 'Attendance', 'Manage'),
  def(PermissionKey.ATTENDANCE_EXPORT, 'Export Attendance', 'Export attendance reports', 'ATTENDANCE', 'Attendance', 'Export'),

  // Leave Management
  def(PermissionKey.LEAVE_VIEW, 'View Leave Requests', 'View leave requests and balances', 'LEAVE', 'Leave Management', 'View'),
  def(PermissionKey.LEAVE_CREATE, 'Apply for Leave', 'Submit leave requests', 'LEAVE', 'Leave Management', 'Create'),
  def(PermissionKey.LEAVE_EDIT, 'Edit Leave Requests', 'Edit or cancel leave requests', 'LEAVE', 'Leave Management', 'Edit'),
  def(PermissionKey.LEAVE_APPROVE, 'Approve Leave', 'Approve leave requests', 'LEAVE', 'Leave Management', 'Approve'),
  def(PermissionKey.LEAVE_REJECT, 'Reject Leave', 'Reject leave requests', 'LEAVE', 'Leave Management', 'Reject'),
  def(PermissionKey.LEAVE_MANAGE, 'Manage Leave Policies', 'Manage leave policies and overrides', 'LEAVE', 'Leave Management', 'Manage'),
  def(PermissionKey.LEAVE_EXPORT, 'Export Leave Reports', 'Export leave reports', 'LEAVE', 'Leave Management', 'Export'),

  // Calendar, Workload, Reports, Notifications
  def(PermissionKey.CALENDAR_VIEW, 'View Calendar', 'View workspace and project calendar', 'CALENDAR', 'Calendar', 'View'),
  def(PermissionKey.CALENDAR_MANAGE, 'Manage Calendar', 'Manage workspace holidays and working calendars', 'CALENDAR', 'Calendar', 'Manage'),
  def(PermissionKey.WORKLOAD_VIEW, 'View Workload', 'View team and member workload', 'WORKLOAD', 'Workload', 'View'),
  def(PermissionKey.WORKLOAD_MANAGE, 'Manage Workload', 'Rebalance workload and capacity', 'WORKLOAD', 'Workload', 'Manage'),
  def(PermissionKey.REPORTS_VIEW, 'View Reports', 'View analytics and reports', 'REPORTS', 'Reports', 'View'),
  def(PermissionKey.REPORTS_CREATE, 'Create Reports', 'Build custom reports', 'REPORTS', 'Reports', 'Create'),
  def(PermissionKey.REPORTS_EXPORT, 'Export Reports', 'Export CSV/Excel reports', 'REPORTS', 'Reports', 'Export'),
  def(PermissionKey.REPORTS_VIEW_OWN, 'View Own Reports', 'Generate and open reports about your own work', 'REPORTS', 'Reports', 'View'),
  def(PermissionKey.REPORTS_VIEW_EMPLOYEE, 'View Employee Reports', 'Filter reports by other people and include employee identifiers', 'REPORTS', 'Reports', 'View'),
  def(PermissionKey.REPORTS_EXPORT_CSV, 'Export CSV Reports', 'Download reports as CSV', 'REPORTS', 'Reports', 'Export'),
  def(PermissionKey.REPORTS_EXPORT_XLSX, 'Export Excel Reports', 'Download reports as Excel workbooks', 'REPORTS', 'Reports', 'Export'),
  def(PermissionKey.REPORTS_EXPORT_PDF, 'Export PDF Reports', 'Download reports as PDF', 'REPORTS', 'Reports', 'Export'),
  def(PermissionKey.REPORTS_SHARE, 'Share Reports', 'Share generated reports with people who can see the same data', 'REPORTS', 'Reports', 'Manage'),
  def(PermissionKey.REPORTS_RENAME, 'Rename Reports', 'Rename generated reports', 'REPORTS', 'Reports', 'Edit'),
  def(PermissionKey.REPORTS_REGENERATE, 'Regenerate Reports', 'Create a fresh version of a report', 'REPORTS', 'Reports', 'Create'),
  def(PermissionKey.REPORTS_CANCEL, 'Cancel Reports', 'Stop a report that is being generated', 'REPORTS', 'Reports', 'Edit'),
  def(PermissionKey.REPORTS_RETRY, 'Retry Reports', 'Retry a report that failed', 'REPORTS', 'Reports', 'Edit'),
  def(PermissionKey.REPORTS_ARCHIVE, 'Archive Reports', 'Archive and restore reports', 'REPORTS', 'Reports', 'Edit'),
  def(PermissionKey.REPORTS_DELETE, 'Delete Reports', 'Delete generated reports and their files', 'REPORTS', 'Reports', 'Delete'),
  def(PermissionKey.REPORTS_MANAGE_TEMPLATES, 'Manage Report Templates', 'Create and change workspace report templates', 'REPORTS', 'Reports', 'Manage'),
  def(PermissionKey.REPORTS_MANAGE_SETTINGS, 'Manage Report Settings', 'Change report retention and defaults', 'REPORTS', 'Reports', 'Manage'),
  def(PermissionKey.REPORTS_VIEW_AUDIT, 'View Report Audit Log', 'See who generated, opened, shared and downloaded reports', 'REPORTS', 'Reports', 'View'),
  def(PermissionKey.NOTIFICATIONS_VIEW, 'View Notifications', 'View workspace notifications', 'NOTIFICATIONS', 'Notifications', 'View'),
  def(PermissionKey.NOTIFICATIONS_MANAGE, 'Manage Notifications', 'Configure workspace notification policies', 'NOTIFICATIONS', 'Notifications', 'Manage'),
  def(PermissionKey.NOTIFICATIONS_RULES_MANAGE, 'Manage Notification Rules', 'Create and manage notification automation rules and escalations', 'NOTIFICATIONS', 'Notifications', 'Manage'),
  def(PermissionKey.NOTIFICATIONS_TEMPLATES_MANAGE, 'Manage Notification Templates', 'Customize permitted workspace notification templates', 'NOTIFICATIONS', 'Notifications', 'Manage'),
  def(PermissionKey.NOTIFICATIONS_LOGS_VIEW, 'View Notification Delivery Logs', 'Inspect workspace notification delivery history and usage metrics', 'NOTIFICATIONS', 'Notifications', 'View'),
  def(PermissionKey.NOTIFICATIONS_RETRY, 'Retry Failed Notifications', 'Retry failed or stuck workspace notification deliveries', 'NOTIFICATIONS', 'Notifications', 'Manage'),

  // Approvals & Workflows
  def(PermissionKey.APPROVAL_READ, 'View Approvals', 'Access approval dashboard, inbox, and requests', 'APPROVAL', 'Approvals', 'View'),
  def(PermissionKey.APPROVAL_SUBMIT, 'Submit Approval Requests', 'Submit tasks, projects, deliverables, time logs for approval', 'APPROVAL', 'Approvals', 'Create'),
  def(PermissionKey.APPROVAL_DECIDE, 'Decide Approvals', 'Approve, reject, or request changes on approval requests', 'APPROVAL', 'Approvals', 'Approve'),
  def(PermissionKey.APPROVAL_MANAGE, 'Manage Approval Workflows', 'Configure approval workflows, stages, rules, and settings', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_EXPORT, 'Export Approval Data', 'Export approval reports and history', 'APPROVAL', 'Approvals', 'Export'),
  def(PermissionKey.APPROVAL_VIEW_DEPARTMENT, 'View Department Approvals', 'See approval requests of the departments they lead', 'APPROVAL', 'Approvals', 'View'),
  def(PermissionKey.APPROVAL_VIEW_ALL, 'View All Approvals', 'See every approval request of the workspace', 'APPROVAL', 'Approvals', 'View'),
  def(PermissionKey.APPROVAL_BULK, 'Approve in Bulk', 'Approve several requests at once where the rule allows it', 'APPROVAL', 'Approvals', 'Approve'),
  def(PermissionKey.APPROVAL_DELEGATE, 'Delegate Approvals', 'Hand their own approvals to somebody else for a time', 'APPROVAL', 'Approvals', 'Approve'),
  def(PermissionKey.APPROVAL_REASSIGN, 'Reassign Approvals', 'Give an approval to another reviewer', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_ESCALATE, 'Escalate Approvals', 'Escalate an approval before its deadline', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_OVERRIDE, 'Override Approvals', 'Decide instead of the reviewers, with a reason and an audit record', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_CANCEL, 'Cancel Approvals', 'Cancel pending approval requests', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_RULE_CREATE, 'Create Approval Rules', 'Create approval rules and workflows', 'APPROVAL', 'Approvals', 'Create'),
  def(PermissionKey.APPROVAL_RULE_EDIT, 'Edit Approval Rules', 'Change, order, enable and disable approval rules', 'APPROVAL', 'Approvals', 'Edit'),
  def(PermissionKey.APPROVAL_RULE_PUBLISH, 'Publish Approval Rules', 'Make an approval rule take effect', 'APPROVAL', 'Approvals', 'Manage'),
  def(PermissionKey.APPROVAL_RULE_ARCHIVE, 'Archive Approval Rules', 'Archive approval rules', 'APPROVAL', 'Approvals', 'Delete'),
  def(PermissionKey.APPROVAL_REPORT_VIEW, 'View Approval Reports', 'Open approval reports and statistics', 'APPROVAL', 'Approvals', 'View'),
  def(PermissionKey.APPROVAL_REPORT_EXPORT, 'Export Approval Reports', 'Download approval reports', 'APPROVAL', 'Approvals', 'Export'),
  def(PermissionKey.APPROVAL_AUDIT_VIEW, 'View Approval Audit', 'Read the approval audit trail and rule history', 'APPROVAL', 'Approvals', 'View'),
  def(PermissionKey.ORG_HIERARCHY_MANAGE, 'Manage Organizational Hierarchy', 'Set department positions and reporting lines', 'DEPARTMENT', 'Departments', 'Manage'),

  // Billing
  def(PermissionKey.BILLING_VIEW, 'View Billing', 'View workspace plan, limits, usage, and invoices', 'BILLING', 'Billing', 'View'),
  def(PermissionKey.BILLING_MANAGE, 'Manage Billing', 'Manage subscription plans and billing preferences', 'BILLING', 'Billing', 'Manage'),

  // Audit Logs & Settings
  def(PermissionKey.AUTOMATION_READ, 'View Automations', 'Open automation rules and their run history', 'TASK', 'Automations', 'View'),
  def(PermissionKey.AUTOMATION_MANAGE, 'Manage Automations', 'Create, change, pause and archive automation rules', 'TASK', 'Automations', 'Manage'),
  def(PermissionKey.WORKLOAD_READ, 'Read Workload', 'Read workload figures of people and projects', 'WORKLOAD', 'Workload', 'View'),
  def(PermissionKey.ANALYTICS_READ, 'View Analytics', 'Read project, department and workspace analytics', 'REPORTS', 'Analytics', 'View'),
  def(PermissionKey.REPORT_READ, 'Read Reports', 'Read workspace report data', 'REPORTS', 'Reports', 'Read'),
  def(PermissionKey.REPORT_MANAGE, 'Manage Reports', 'Create, share, schedule and delete reports', 'REPORTS', 'Reports', 'Manage'),
  def(PermissionKey.DASHBOARD_MANAGE, 'Manage Dashboards', 'Create and change shared dashboards', 'DASHBOARD', 'Dashboard', 'Manage'),
  def(PermissionKey.ACTIVITY_VIEW, 'View Activity', 'Open the workspace and project activity history', 'AUDIT', 'Activity', 'View'),
  def(PermissionKey.ARCHIVE_VIEW, 'View Archive', 'Open the list of archived tasks', 'TASK', 'Archive', 'View'),
  def(PermissionKey.TRASH_VIEW, 'View Trash', 'Open the list of deleted tasks', 'TASK', 'Trash', 'View'),
  def(PermissionKey.WORKSPACES_VIEW, 'View Workspaces Page', 'Open the workspace management page', 'WORKSPACE', 'Workspaces', 'View'),
  def(PermissionKey.AUDIT_READ, 'View Audit Logs', 'Inspect workspace security and activity audit logs', 'AUDIT', 'Audit Logs', 'View'),
  def(PermissionKey.AUDIT_EXPORT, 'Export Audit Logs', 'Export workspace audit trail', 'AUDIT', 'Audit Logs', 'Export'),
  def(PermissionKey.SETTINGS_READ, 'View Settings', 'View workspace settings', 'SETTINGS', 'Settings', 'View'),
  def(PermissionKey.SETTINGS_UPDATE, 'Update Settings', 'Modify general, branding, task, HR, and notification settings', 'SETTINGS', 'Settings', 'Edit'),
  def(PermissionKey.SETTINGS_SECURITY, 'Manage Security Settings', 'Configure security policies and access controls', 'SETTINGS', 'Settings', 'Manage'),
  def(PermissionKey.TASK_SETTINGS_VIEW, 'View Task Settings', 'View workspace task configuration and inherited settings', 'SETTINGS', 'Task Settings', 'View'),
  def(PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE, 'Manage Task Reminders Settings', 'Configure task reminder limits, defaults, and schedules', 'SETTINGS', 'Task Settings', 'Manage'),
  def(PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE, 'Manage Task Approval Policies', 'Configure master task approvals and dynamic approval rules', 'SETTINGS', 'Task Settings', 'Manage'),
  def(PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE, 'Manage Task Checklist Policies', 'Configure checklist automation, blockers, approvals, and proof requirements', 'SETTINGS', 'Task Settings', 'Manage'),
  def(PermissionKey.CHECKLIST_REVIEW, 'Review Checklist Proofs', 'Approve or request changes on checklist proof submissions', 'CHECKLIST', 'Tasks', 'Approve'),
  def(PermissionKey.TASK_SETTINGS_FILTERS_MANAGE, 'Manage Task Filters & Due Times', 'Configure workspace default due time and shared task views', 'SETTINGS', 'Task Settings', 'Manage'),
  def(PermissionKey.TASK_SETTINGS_WORKLOAD_MANAGE, 'Manage Workload Criteria', 'Configure workload thresholds, calculation modes, and overload policies', 'WORKLOAD', 'Workload', 'Manage'),
  def(PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE, 'Manage Auto Time Tracking Rules', 'Configure automatic time tracking policies and tracking rules', 'TIME_TRACKING', 'Tasks', 'Manage'),
  def(PermissionKey.TIME_TRACKING_APPROVE, 'Approve Time Logs', 'Approve or reject adjusted manual task time entries', 'TIME_TRACKING', 'Tasks', 'Approve'),
  def(PermissionKey.TASK_SETTINGS_FIELDS_MANAGE, 'Manage Custom Task Fields', 'Create, scope, archive, and configure task custom fields', 'CUSTOM_FIELD', 'Task Settings', 'Manage'),
  def(PermissionKey.IDEA_READ, 'View Ideas', 'View workspace ideas and notes backlog', 'IDEA', 'Ideas', 'View'),
  def(PermissionKey.IDEA_CREATE, 'Create Ideas', 'Capture ideas and edit your own', 'IDEA', 'Ideas', 'Create'),
  def(PermissionKey.IDEA_MANAGE, 'Manage Ideas', 'Edit, archive, restore and delete ideas created by others', 'IDEA', 'Ideas', 'Manage'),
  def(PermissionKey.IDEA_SHARE, 'Share Ideas', 'Share ideas with the workspace or departments', 'IDEA', 'Ideas', 'Share'),
  def(PermissionKey.IDEA_COLLABORATE, 'Vote and Comment on Ideas', 'Vote, comment, react and attach files', 'IDEA', 'Ideas', 'Comment'),
  def(PermissionKey.IDEA_SUGGEST, 'Suggest on Ideas', 'Submit suggestions and feedback', 'IDEA', 'Ideas', 'Suggest'),
  def(PermissionKey.IDEA_REVIEW, 'Review Ideas', 'Approve, reject or request changes on submitted ideas', 'IDEA', 'Ideas', 'Approve'),
  def(PermissionKey.IDEA_PROMOTE, 'Promote Ideas to Tasks', 'Convert ideas into tasks', 'IDEA', 'Ideas', 'Convert'),
  def(PermissionKey.IDEA_SCHEDULE, 'Schedule Idea Conversions', 'Schedule automatic conversion of ideas', 'IDEA', 'Ideas', 'Schedule'),
  def(PermissionKey.IDEA_STAGES_MANAGE, 'Manage Idea Board Stages', 'Add, rename, reorder and limit idea board columns', 'IDEA', 'Ideas', 'Manage Stages'),
  def(PermissionKey.INTEGRATIONS_READ, 'View Integrations', 'View configured workspace integrations', 'INTEGRATIONS', 'Integrations', 'View'),
  def(PermissionKey.INTEGRATIONS_MANAGE, 'Manage Integrations', 'Configure WhatsApp, Email, Calendar, and webhook integrations', 'INTEGRATIONS', 'Integrations', 'Manage'),
  def(PermissionKey.AI_USE, 'Use AI Features', 'Generate, rewrite, summarize, translate, extract and transcribe with Intellix AI', 'AI', 'AI', 'Use'),
  def(PermissionKey.AI_READ, 'View AI Usage', 'View AI usage, cost and the request log of the workspace', 'AI', 'AI', 'View'),
  def(PermissionKey.AI_MANAGE, 'AI Billing Requests', 'See AI usage and billing and ask the platform for more AI credits or a higher limit (AI configuration is managed by the platform)', 'AI', 'AI', 'Manage'),
];

/**
 * System built-in role keys
 */
export enum SystemRoleKey {
  OWNER = 'OWNER',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  DEPARTMENT_HEAD = 'DEPARTMENT_HEAD',
  PROJECT_MANAGER = 'PROJECT_MANAGER',
  HR_MANAGER = 'HR_MANAGER',
  MEMBER = 'MEMBER',
  PROJECT_COLLABORATOR = 'PROJECT_COLLABORATOR',
  VIEWER = 'VIEWER',
  GUEST = 'GUEST',
}

/**
 * Protected owner-only permissions that cannot be granted to non-owners via delegation
 * or overridden away from the workspace owner.
 */
export const OWNER_ONLY_PERMISSIONS: PermissionKey[] = [
  PermissionKey.WORKSPACE_DELETE,
  PermissionKey.WORKSPACE_TRANSFER_OWNERSHIP,
  PermissionKey.ORGANIZATION_DELETE,
  PermissionKey.ORGANIZATION_TRANSFER_OWNERSHIP,
];

/**
 * Baseline Permission Mappings for System Roles
 */
export const ORGANIZATION_ROLE_PERMISSIONS: Record<SystemRoleKey, PermissionKey[]> = {
  [SystemRoleKey.OWNER]: Object.values(PermissionKey),
  [SystemRoleKey.ADMIN]: [
    PermissionKey.ORGANIZATION_READ,
    PermissionKey.ORGANIZATION_UPDATE,
    PermissionKey.ORGANIZATION_ARCHIVE,
    PermissionKey.ORGANIZATION_MEMBERS_READ,
    PermissionKey.ORGANIZATION_MEMBERS_INVITE,
    PermissionKey.ORGANIZATION_MEMBERS_REMOVE,
    PermissionKey.ORGANIZATION_MEMBERS_SUSPEND,
    PermissionKey.ORGANIZATION_MEMBERS_MANAGE_ROLES,
    PermissionKey.ORGANIZATION_ROLES_READ,
    PermissionKey.ORGANIZATION_ROLES_CREATE,
    PermissionKey.ORGANIZATION_ROLES_UPDATE,
    PermissionKey.WORKSPACE_CREATE,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_UPDATE,
    PermissionKey.WORKSPACE_ARCHIVE,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.WORKSPACE_MEMBERS_INVITE,
    PermissionKey.WORKSPACE_MEMBERS_EDIT,
    PermissionKey.WORKSPACE_MEMBERS_REMOVE,
    PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES,
    PermissionKey.WORKSPACE_ROLES_READ,
    PermissionKey.WORKSPACE_ROLES_CREATE,
    PermissionKey.WORKSPACE_ROLES_UPDATE,
    PermissionKey.TEAM_CREATE,
    PermissionKey.TEAM_READ,
    PermissionKey.TEAM_UPDATE,
    PermissionKey.TEAM_ARCHIVE,
    PermissionKey.TEAM_MEMBERS_MANAGE,
    PermissionKey.INVITATION_CREATE,
    PermissionKey.INVITATION_READ,
    PermissionKey.INVITATION_EDIT,
    PermissionKey.INVITATION_RESEND,
    PermissionKey.INVITATION_REVOKE,
    PermissionKey.INVITATION_IMPORT,
    PermissionKey.AUDIT_READ,
    PermissionKey.SETTINGS_READ,
    PermissionKey.SETTINGS_UPDATE,
    PermissionKey.DASHBOARD_VIEW,
  ],
  [SystemRoleKey.MANAGER]: [
    PermissionKey.ORGANIZATION_READ,
    PermissionKey.ORGANIZATION_MEMBERS_READ,
    PermissionKey.ORGANIZATION_MEMBERS_INVITE,
    PermissionKey.WORKSPACE_CREATE,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_UPDATE,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.WORKSPACE_MEMBERS_INVITE,
    PermissionKey.TEAM_CREATE,
    PermissionKey.TEAM_READ,
    PermissionKey.TEAM_UPDATE,
    PermissionKey.TEAM_MEMBERS_MANAGE,
    PermissionKey.INVITATION_CREATE,
    PermissionKey.INVITATION_READ,
    PermissionKey.SETTINGS_READ,
    PermissionKey.DASHBOARD_VIEW,
  ],
  // Workspace-only roles
  [SystemRoleKey.DEPARTMENT_HEAD]: [],
  [SystemRoleKey.PROJECT_MANAGER]: [],
  [SystemRoleKey.HR_MANAGER]: [],
  [SystemRoleKey.MEMBER]: [
    PermissionKey.ORGANIZATION_READ,
    PermissionKey.ORGANIZATION_MEMBERS_READ,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.TEAM_READ,
    PermissionKey.SETTINGS_READ,
    PermissionKey.DASHBOARD_VIEW,
  ],
  [SystemRoleKey.VIEWER]: [
    PermissionKey.ORGANIZATION_READ,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.TEAM_READ,
    PermissionKey.DASHBOARD_VIEW,
  ],
  [SystemRoleKey.PROJECT_COLLABORATOR]: [
    PermissionKey.WORKSPACE_READ,
    PermissionKey.DASHBOARD_VIEW,
  ],
  [SystemRoleKey.GUEST]: [PermissionKey.WORKSPACE_READ],
};

export const WORKSPACE_ROLE_PERMISSIONS: Record<SystemRoleKey, PermissionKey[]> = {
  [SystemRoleKey.OWNER]: Object.values(PermissionKey),
  [SystemRoleKey.ADMIN]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.CUSTOM_FIELD_CREATE,
    PermissionKey.CUSTOM_FIELD_UPDATE,
    PermissionKey.CUSTOM_FIELD_ARCHIVE,
    PermissionKey.CUSTOM_FIELD_RESTORE,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.REPORTS_VIEW_EMPLOYEE,
    PermissionKey.REPORTS_SHARE,
    PermissionKey.REPORTS_MANAGE_TEMPLATES,
    PermissionKey.REPORTS_MANAGE_SETTINGS,
    PermissionKey.REPORTS_VIEW_AUDIT,
    PermissionKey.ACTIVITY_VIEW,
    PermissionKey.ARCHIVE_VIEW,
    PermissionKey.TRASH_VIEW,
    PermissionKey.WORKSPACES_VIEW,
    PermissionKey.AUTOMATION_READ,
    PermissionKey.AUTOMATION_MANAGE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_UPDATE,
    PermissionKey.WORKSPACE_ARCHIVE,
    PermissionKey.WORKSPACE_RESTORE,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.WORKSPACE_MEMBERS_INVITE,
    PermissionKey.WORKSPACE_MEMBERS_EDIT,
    PermissionKey.WORKSPACE_MEMBERS_REMOVE,
    PermissionKey.WORKSPACE_MEMBERS_SUSPEND,
    PermissionKey.WORKSPACE_MEMBERS_DEACTIVATE,
    PermissionKey.WORKSPACE_MEMBERS_MANAGE_ROLES,
    PermissionKey.WORKSPACE_ROLES_READ,
    PermissionKey.WORKSPACE_ROLES_CREATE,
    PermissionKey.WORKSPACE_ROLES_UPDATE,
    PermissionKey.WORKSPACE_ROLES_DELETE,
    PermissionKey.PERMISSIONS_MANAGE,
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.EMPLOYEES_CREATE,
    PermissionKey.EMPLOYEES_EDIT,
    PermissionKey.EMPLOYEES_DELETE,
    PermissionKey.EMPLOYEES_MANAGE,
    PermissionKey.EMPLOYEES_EXPORT,
    PermissionKey.INVITATION_CREATE,
    PermissionKey.INVITATION_READ,
    PermissionKey.INVITATION_EDIT,
    PermissionKey.INVITATION_RESEND,
    PermissionKey.INVITATION_REVOKE,
    PermissionKey.INVITATION_IMPORT,
    PermissionKey.AUDIT_READ,
    PermissionKey.AUDIT_EXPORT,
    PermissionKey.SETTINGS_READ,
    PermissionKey.SETTINGS_UPDATE,
    PermissionKey.SETTINGS_SECURITY,
    PermissionKey.TASK_SETTINGS_VIEW,
    PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE,
    PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE,
    PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE,
    PermissionKey.CHECKLIST_REVIEW,
    PermissionKey.TASK_SETTINGS_FILTERS_MANAGE,
    PermissionKey.TASK_SETTINGS_WORKLOAD_MANAGE,
    PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE,
    PermissionKey.TIME_TRACKING_APPROVE,
    PermissionKey.TASK_SETTINGS_FIELDS_MANAGE,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.AI_READ,
    PermissionKey.AI_MANAGE,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.IDEA_REVIEW,
    PermissionKey.IDEA_STAGES_MANAGE,
    PermissionKey.IDEA_MANAGE,
    PermissionKey.INTEGRATIONS_READ,
    PermissionKey.INTEGRATIONS_MANAGE,
    PermissionKey.BILLING_VIEW,
    PermissionKey.PROJECT_CREATE,
    PermissionKey.PROJECT_READ,
    PermissionKey.PROJECT_UPDATE,
    PermissionKey.PROJECT_ARCHIVE,
    PermissionKey.PROJECT_RESTORE,
    PermissionKey.PROJECT_DELETE,
    PermissionKey.PROJECT_MANAGE_MEMBERS,
    PermissionKey.PROJECT_MANAGE_MILESTONES,
    PermissionKey.PROJECT_VIEW_REPORTS,
    PermissionKey.PROJECT_MANAGE_SETTINGS,
    PermissionKey.PROJECT_EXPORT,
    PermissionKey.PROJECT_MANAGE_CLIENTS,
    PermissionKey.PROJECT_REQUEST_CLIENT_APPROVAL,
    PermissionKey.CLIENT_READ,
    PermissionKey.CLIENT_CREATE,
    PermissionKey.CLIENT_UPDATE,
    PermissionKey.CLIENT_ARCHIVE,
    PermissionKey.FOLDER_CREATE,
    PermissionKey.FOLDER_READ,
    PermissionKey.FOLDER_UPDATE,
    PermissionKey.FOLDER_DELETE,
    PermissionKey.TASK_LIST_CREATE,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.TASK_LIST_UPDATE,
    PermissionKey.TASK_LIST_DELETE,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_DELETE,
    PermissionKey.TASK_ARCHIVE,
    PermissionKey.TASK_RESTORE,
    PermissionKey.TASK_MOVE,
    PermissionKey.TASK_ASSIGN,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.TASK_REOPEN,
    PermissionKey.TASK_APPROVE,
    PermissionKey.TASK_EXPORT,
    PermissionKey.CHECKLIST_MANAGE,
    PermissionKey.CHECKLIST_CONFIGURE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.LABEL_CREATE,
    PermissionKey.LABEL_MANAGE,
    PermissionKey.CUSTOM_FIELD_MANAGE,
    PermissionKey.DEPENDENCY_MANAGE,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.TIME_TRACKING_MANAGE,
    PermissionKey.TEMPLATE_MANAGE,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.COMMENT_DELETE,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.ATTACHMENT_DELETE,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.DEPARTMENT_CREATE,
    PermissionKey.DEPARTMENT_UPDATE,
    PermissionKey.DEPARTMENT_DELETE,
    PermissionKey.DEPARTMENT_ARCHIVE,
    PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    PermissionKey.DEPARTMENT_MANAGE_MANAGERS,
    PermissionKey.DEPARTMENT_ASSIGN_TASKS,
    PermissionKey.DEPARTMENT_VIEW_REPORTS,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.ATTENDANCE_EDIT,
    PermissionKey.ATTENDANCE_APPROVE,
    PermissionKey.ATTENDANCE_REJECT,
    PermissionKey.ATTENDANCE_MANAGE,
    PermissionKey.ATTENDANCE_EXPORT,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.LEAVE_EDIT,
    PermissionKey.LEAVE_APPROVE,
    PermissionKey.LEAVE_REJECT,
    PermissionKey.LEAVE_MANAGE,
    PermissionKey.LEAVE_EXPORT,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.CALENDAR_MANAGE,
    PermissionKey.WORKLOAD_READ,
    PermissionKey.WORKLOAD_VIEW,
    PermissionKey.WORKLOAD_MANAGE,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.DASHBOARD_MANAGE,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORT_MANAGE,
    PermissionKey.REPORTS_VIEW,
    PermissionKey.REPORTS_CREATE,
    PermissionKey.REPORTS_EXPORT,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.NOTIFICATIONS_MANAGE,
    PermissionKey.NOTIFICATIONS_RULES_MANAGE,
    PermissionKey.NOTIFICATIONS_TEMPLATES_MANAGE,
    PermissionKey.NOTIFICATIONS_LOGS_VIEW,
    PermissionKey.NOTIFICATIONS_RETRY,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.APPROVAL_DECIDE,
    PermissionKey.APPROVAL_MANAGE,
    PermissionKey.APPROVAL_EXPORT,
    PermissionKey.APPROVAL_VIEW_DEPARTMENT,
    PermissionKey.APPROVAL_VIEW_ALL,
    PermissionKey.APPROVAL_BULK,
    PermissionKey.APPROVAL_DELEGATE,
    PermissionKey.APPROVAL_REASSIGN,
    PermissionKey.APPROVAL_ESCALATE,
    PermissionKey.APPROVAL_OVERRIDE,
    PermissionKey.APPROVAL_CANCEL,
    PermissionKey.APPROVAL_RULE_CREATE,
    PermissionKey.APPROVAL_RULE_EDIT,
    PermissionKey.APPROVAL_RULE_PUBLISH,
    PermissionKey.APPROVAL_RULE_ARCHIVE,
    PermissionKey.APPROVAL_REPORT_VIEW,
    PermissionKey.APPROVAL_REPORT_EXPORT,
    PermissionKey.APPROVAL_AUDIT_VIEW,
    PermissionKey.ORG_HIERARCHY_MANAGE,
  ],
  [SystemRoleKey.MANAGER]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.REPORTS_VIEW_EMPLOYEE,
    PermissionKey.REPORTS_SHARE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.EMPLOYEES_EDIT,
    PermissionKey.INVITATION_READ,
    PermissionKey.PROJECT_CREATE,
    PermissionKey.PROJECT_READ,
    PermissionKey.PROJECT_UPDATE,
    PermissionKey.PROJECT_ARCHIVE,
    PermissionKey.PROJECT_MANAGE_MEMBERS,
    PermissionKey.PROJECT_MANAGE_MILESTONES,
    PermissionKey.PROJECT_VIEW_REPORTS,
    PermissionKey.PROJECT_MANAGE_CLIENTS,
    PermissionKey.PROJECT_REQUEST_CLIENT_APPROVAL,
    PermissionKey.CLIENT_READ,
    PermissionKey.CLIENT_CREATE,
    PermissionKey.CLIENT_UPDATE,
    PermissionKey.FOLDER_CREATE,
    PermissionKey.FOLDER_READ,
    PermissionKey.FOLDER_UPDATE,
    PermissionKey.TASK_LIST_CREATE,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.TASK_LIST_UPDATE,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_MOVE,
    PermissionKey.TASK_ASSIGN,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.TASK_REOPEN,
    PermissionKey.TASK_APPROVE,
    PermissionKey.CHECKLIST_MANAGE,
    PermissionKey.CHECKLIST_CONFIGURE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.LABEL_CREATE,
    PermissionKey.LABEL_MANAGE,
    PermissionKey.DEPENDENCY_MANAGE,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.TEMPLATE_MANAGE,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.COMMENT_DELETE,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.DEPARTMENT_UPDATE,
    PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    PermissionKey.DEPARTMENT_ASSIGN_TASKS,
    PermissionKey.DEPARTMENT_VIEW_REPORTS,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.ATTENDANCE_APPROVE,
    PermissionKey.ATTENDANCE_REJECT,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.LEAVE_APPROVE,
    PermissionKey.LEAVE_REJECT,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.WORKLOAD_READ,
    PermissionKey.WORKLOAD_VIEW,
    PermissionKey.WORKLOAD_MANAGE,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORT_MANAGE,
    PermissionKey.REPORTS_VIEW,
    PermissionKey.REPORTS_CREATE,
    PermissionKey.REPORTS_EXPORT,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.APPROVAL_DECIDE,
    PermissionKey.APPROVAL_EXPORT,
    PermissionKey.TASK_SETTINGS_VIEW,
    PermissionKey.CHECKLIST_REVIEW,
    PermissionKey.TIME_TRACKING_APPROVE,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.AI_READ,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.IDEA_REVIEW,
    PermissionKey.IDEA_MANAGE,
    PermissionKey.INTEGRATIONS_READ,
    PermissionKey.APPROVAL_VIEW_DEPARTMENT,
    PermissionKey.APPROVAL_BULK,
    PermissionKey.APPROVAL_DELEGATE,
    PermissionKey.APPROVAL_REPORT_VIEW,
  ],
  [SystemRoleKey.DEPARTMENT_HEAD]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_CREATE,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.REPORTS_VIEW_EMPLOYEE,
    PermissionKey.REPORTS_SHARE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.IDEA_REVIEW,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.DEPARTMENT_UPDATE,
    PermissionKey.DEPARTMENT_MANAGE_MEMBERS,
    PermissionKey.DEPARTMENT_ASSIGN_TASKS,
    PermissionKey.DEPARTMENT_VIEW_REPORTS,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_MOVE,
    PermissionKey.TASK_ASSIGN,
    PermissionKey.TASK_REOPEN,
    PermissionKey.TASK_APPROVE,
    PermissionKey.CHECKLIST_MANAGE,
    PermissionKey.CHECKLIST_REVIEW,
    PermissionKey.LABEL_CREATE,
    PermissionKey.ATTENDANCE_APPROVE,
    PermissionKey.ATTENDANCE_REJECT,
    PermissionKey.LEAVE_APPROVE,
    PermissionKey.LEAVE_REJECT,
    PermissionKey.WORKLOAD_READ,
    PermissionKey.WORKLOAD_VIEW,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORTS_VIEW,
    PermissionKey.REPORTS_EXPORT,
    PermissionKey.APPROVAL_DECIDE,
    PermissionKey.TIME_TRACKING_APPROVE,
    PermissionKey.TASK_SETTINGS_VIEW,
    PermissionKey.APPROVAL_VIEW_DEPARTMENT,
    PermissionKey.APPROVAL_BULK,
    PermissionKey.APPROVAL_DELEGATE,
    PermissionKey.APPROVAL_REPORT_VIEW,
  ],
  [SystemRoleKey.PROJECT_MANAGER]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_CREATE,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.REPORTS_VIEW_EMPLOYEE,
    PermissionKey.REPORTS_SHARE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.PROJECT_CREATE,
    PermissionKey.PROJECT_UPDATE,
    PermissionKey.PROJECT_MANAGE_MEMBERS,
    PermissionKey.PROJECT_MANAGE_MILESTONES,
    PermissionKey.PROJECT_VIEW_REPORTS,
    PermissionKey.PROJECT_MANAGE_CLIENTS,
    PermissionKey.PROJECT_REQUEST_CLIENT_APPROVAL,
    PermissionKey.CLIENT_READ,
    PermissionKey.FOLDER_CREATE,
    PermissionKey.FOLDER_UPDATE,
    PermissionKey.TASK_LIST_CREATE,
    PermissionKey.TASK_LIST_UPDATE,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_MOVE,
    PermissionKey.TASK_ASSIGN,
    PermissionKey.TASK_REOPEN,
    PermissionKey.TASK_APPROVE,
    PermissionKey.CHECKLIST_MANAGE,
    PermissionKey.CHECKLIST_CONFIGURE,
    PermissionKey.CHECKLIST_REVIEW,
    PermissionKey.LABEL_CREATE,
    PermissionKey.DEPENDENCY_MANAGE,
    PermissionKey.WORKLOAD_READ,
    PermissionKey.WORKLOAD_VIEW,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORTS_VIEW,
    PermissionKey.APPROVAL_DECIDE,
    PermissionKey.TIME_TRACKING_APPROVE,
    PermissionKey.TASK_SETTINGS_VIEW,
    PermissionKey.APPROVAL_BULK,
    PermissionKey.APPROVAL_DELEGATE,
    PermissionKey.APPROVAL_REPORT_VIEW,
  ],
  // HR authority covers people and attendance; it deliberately excludes task administration
  [SystemRoleKey.HR_MANAGER]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.REPORTS_VIEW_EMPLOYEE,
    PermissionKey.REPORTS_SHARE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.EMPLOYEES_VIEW,
    PermissionKey.EMPLOYEES_CREATE,
    PermissionKey.EMPLOYEES_EDIT,
    PermissionKey.EMPLOYEES_MANAGE,
    PermissionKey.EMPLOYEES_EXPORT,
    PermissionKey.DEPARTMENT_VIEW,
    PermissionKey.ATTENDANCE_EDIT,
    PermissionKey.ATTENDANCE_APPROVE,
    PermissionKey.ATTENDANCE_REJECT,
    PermissionKey.ATTENDANCE_MANAGE,
    PermissionKey.ATTENDANCE_EXPORT,
    PermissionKey.LEAVE_EDIT,
    PermissionKey.LEAVE_APPROVE,
    PermissionKey.LEAVE_REJECT,
    PermissionKey.LEAVE_MANAGE,
    PermissionKey.LEAVE_EXPORT,
    PermissionKey.ANALYTICS_READ,
    PermissionKey.REPORT_READ,
    PermissionKey.REPORTS_VIEW,
    PermissionKey.REPORTS_EXPORT,
    PermissionKey.APPROVAL_DELEGATE,
    PermissionKey.ORG_HIERARCHY_MANAGE,
    PermissionKey.APPROVAL_DECIDE,
  ],
  [SystemRoleKey.MEMBER]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.REPORTS_EXPORT_CSV,
    PermissionKey.REPORTS_EXPORT_XLSX,
    PermissionKey.REPORTS_EXPORT_PDF,
    PermissionKey.REPORTS_RENAME,
    PermissionKey.REPORTS_REGENERATE,
    PermissionKey.REPORTS_CANCEL,
    PermissionKey.REPORTS_RETRY,
    PermissionKey.REPORTS_ARCHIVE,
    PermissionKey.REPORTS_DELETE,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.WORKSPACE_MEMBERS_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.TASK_REOPEN,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.LABEL_CREATE,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.VIEW_MANAGE,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.ATTENDANCE_VIEW,
    PermissionKey.ATTENDANCE_CREATE,
    PermissionKey.LEAVE_VIEW,
    PermissionKey.LEAVE_CREATE,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.APPROVAL_READ,
    PermissionKey.APPROVAL_SUBMIT,
    PermissionKey.APPROVAL_DECIDE,
    PermissionKey.TASK_SETTINGS_VIEW,
    PermissionKey.IDEA_READ,
    PermissionKey.AI_USE,
    PermissionKey.IDEA_CREATE,
    PermissionKey.IDEA_SHARE,
    PermissionKey.IDEA_COLLABORATE,
    PermissionKey.IDEA_SUGGEST,
    PermissionKey.IDEA_PROMOTE,
    PermissionKey.IDEA_SCHEDULE,
    PermissionKey.APPROVAL_DELEGATE,
  ],
  [SystemRoleKey.PROJECT_COLLABORATOR]: [
    PermissionKey.WORKSPACE_READ,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.PROJECT_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.TASK_CREATE,
    PermissionKey.TASK_READ,
    PermissionKey.TASK_UPDATE,
    PermissionKey.TASK_COMPLETE,
    PermissionKey.CHECKLIST_COMPLETE,
    PermissionKey.CHECKLIST_SUBMIT_PROOF,
    PermissionKey.TIME_TRACKING_CREATE,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.COMMENT_CREATE,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_CREATE,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
  ],
  [SystemRoleKey.VIEWER]: [
    PermissionKey.CUSTOM_FIELD_VIEW,
    PermissionKey.REPORTS_VIEW_OWN,
    PermissionKey.DASHBOARD_VIEW,
    PermissionKey.WORKSPACE_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.FOLDER_READ,
    PermissionKey.TASK_LIST_READ,
    PermissionKey.TASK_READ,
    PermissionKey.TIME_TRACKING_READ,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_READ,
    PermissionKey.CALENDAR_VIEW,
    PermissionKey.NOTIFICATIONS_VIEW,
    PermissionKey.APPROVAL_READ,
    PermissionKey.IDEA_READ,
  ],
  [SystemRoleKey.GUEST]: [
    PermissionKey.WORKSPACE_READ,
    PermissionKey.PROJECT_READ,
    PermissionKey.TASK_READ,
    PermissionKey.COMMENT_READ,
    PermissionKey.ATTACHMENT_READ,
  ],
};

/**
 * Default Data Visibility Scopes per System Workspace Role
 */
export function getDefaultRolePermissionScope(
  roleKey: SystemRoleKey | string,
  permissionKey: PermissionKey | string,
): PermissionScope {
  if (roleKey === SystemRoleKey.OWNER || roleKey === SystemRoleKey.ADMIN) {
    return PermissionScope.ALL;
  }

  if (roleKey === SystemRoleKey.MANAGER) {
    if (
      permissionKey.startsWith('task.') ||
      permissionKey.startsWith('employees.') ||
      permissionKey.startsWith('attendance.') ||
      permissionKey.startsWith('leave.') ||
      permissionKey.startsWith('workload.') ||
      permissionKey.startsWith('reports.')
    ) {
      return PermissionScope.TEAM;
    }
    if (permissionKey.startsWith('departments.') || permissionKey.startsWith('project.')) {
      return PermissionScope.ASSIGNED;
    }
    return PermissionScope.TEAM;
  }

  if (roleKey === SystemRoleKey.DEPARTMENT_HEAD) {
    return /^(task|employees|attendance|leave|workload|reports|departments|analytics|workspace\.members)\./.test(
      permissionKey,
    )
      ? PermissionScope.DEPARTMENT
      : PermissionScope.ASSIGNED;
  }

  if (roleKey === SystemRoleKey.PROJECT_MANAGER) {
    if (/^(attendance|leave|employees)\./.test(permissionKey)) return PermissionScope.OWN;
    if (permissionKey.startsWith('workspace.members.')) return PermissionScope.TEAM;
    return /^(project|task|task_list|folder|reports|workload|analytics)\./.test(permissionKey)
      ? PermissionScope.SELECTED_PROJECTS
      : PermissionScope.ASSIGNED;
  }

  if (roleKey === SystemRoleKey.HR_MANAGER) {
    return /^(employees|attendance|leave|departments|workspace\.members)\./.test(permissionKey)
      ? PermissionScope.ALL
      : PermissionScope.ASSIGNED;
  }

  if (roleKey === SystemRoleKey.MEMBER) {
    if (permissionKey.startsWith('task.') || permissionKey.startsWith('project.') || permissionKey.startsWith('calendar.') || permissionKey.startsWith('checklist.')) {
      return PermissionScope.ASSIGNED;
    }
    if (
      permissionKey.startsWith('employees.') ||
      permissionKey.startsWith('attendance.') ||
      permissionKey.startsWith('leave.') ||
      permissionKey.startsWith('reports.') ||
      permissionKey.startsWith('dashboard.') ||
      permissionKey.startsWith('departments.')
    ) {
      return PermissionScope.OWN;
    }
    return PermissionScope.OWN;
  }

  if (roleKey === SystemRoleKey.PROJECT_COLLABORATOR || roleKey === SystemRoleKey.GUEST) {
    if (
      permissionKey.startsWith('project.') ||
      permissionKey.startsWith('task.') ||
      permissionKey.startsWith('folder.') ||
      permissionKey.startsWith('task_list.') ||
      permissionKey.startsWith('comment.') ||
      permissionKey.startsWith('attachment.')
    ) {
      return PermissionScope.SELECTED_PROJECTS;
    }
    return PermissionScope.ASSIGNED;
  }

  return PermissionScope.OWN;
}

export const PERMISSION_KEYS = PermissionKey;

export type WorkspaceModuleKey =
  | 'tasks'
  | 'projects'
  | 'ideas'
  | 'employees'
  | 'departments'
  | 'clients'
  | 'templates'
  | 'checklists'
  | 'attendance'
  | 'leave'
  | 'approvals'
  | 'automation'
  | 'reports'
  | 'activity'
  | 'time_tracking'
  | 'calendar'
  | 'integrations'
  | 'billing';

export const ALL_WORKSPACE_MODULES: WorkspaceModuleKey[] = [
  'tasks',
  'projects',
  'ideas',
  'employees',
  'departments',
  'clients',
  'templates',
  'checklists',
  'attendance',
  'leave',
  'approvals',
  'automation',
  'reports',
  'activity',
  'time_tracking',
  'calendar',
  'integrations',
  'billing',
];

export const PERSONAL_DEFAULT_MODULES: WorkspaceModuleKey[] = [
  'tasks',
  'projects',
  'ideas',
  'templates',
  'checklists',
  'reports',
  'activity',
  'time_tracking',
  'calendar',
];

export const TEAM_DEFAULT_MODULES: WorkspaceModuleKey[] = [
  'tasks',
  'projects',
  'ideas',
  'departments',
  'clients',
  'templates',
  'checklists',
  'approvals',
  'automation',
  'reports',
  'activity',
  'time_tracking',
  'calendar',
  'integrations',
  'billing',
];

export const BUSINESS_DEFAULT_MODULES: WorkspaceModuleKey[] = [...ALL_WORKSPACE_MODULES];

export const ORGANIZATIONAL_ONLY_MODULES: WorkspaceModuleKey[] = [
  'employees',
  'departments',
  'clients',
  'attendance',
  'leave',
  'approvals',
  'automation',
  'billing',
];

export const MODULE_DEPENDENCY_WARNINGS: Record<string, string[]> = {
  tasks: ['projects', 'checklists', 'time_tracking', 'reports', 'approvals', 'automation'],
  projects: ['clients', 'reports'],
  attendance: ['leave'],
  employees: ['attendance', 'leave', 'departments'],
  clients: ['projects'],
  approvals: ['tasks', 'projects', 'attendance'],
};

export function resolveDefaultWorkspaceModules(workspaceType?: string | null): WorkspaceModuleKey[] {
  const normalized = (workspaceType || 'TEAM').toUpperCase();
  if (normalized === 'PERSONAL') return [...PERSONAL_DEFAULT_MODULES];
  if (normalized === 'TEAM') return [...TEAM_DEFAULT_MODULES];
  return [...BUSINESS_DEFAULT_MODULES];
}

export function getModuleForPermissionKey(permissionKey: string): WorkspaceModuleKey | null {
  if (permissionKey.startsWith('attendance.')) return 'attendance';
  if (permissionKey.startsWith('leave.')) return 'leave';
  if (permissionKey.startsWith('employees.')) return 'employees';
  if (permissionKey.startsWith('departments.') || permissionKey.startsWith('org_hierarchy.')) return 'departments';
  if (permissionKey.startsWith('clients.') || permissionKey === PermissionKey.PROJECT_MANAGE_CLIENTS) {
    return 'clients';
  }
  if (/^approval(_rule|_report|_audit)?\./.test(permissionKey)) return 'approvals';
  if (permissionKey.startsWith('automation.')) return 'automation';
  if (permissionKey.startsWith('activity.')) return 'activity';
  if (permissionKey.startsWith('archive.') || permissionKey.startsWith('trash.')) return 'tasks';
  if (permissionKey.startsWith('reports.') || permissionKey.startsWith('analytics.')) return 'reports';
  if (permissionKey.startsWith('time_tracking.') || permissionKey === PermissionKey.TASK_SETTINGS_TIME_TRACKING_MANAGE) {
    return 'time_tracking';
  }
  if (permissionKey.startsWith('template.')) return 'templates';
  if (permissionKey.startsWith('checklist.') || permissionKey === PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE) {
    return 'checklists';
  }
  if (permissionKey.startsWith('calendar.')) return 'calendar';
  if (permissionKey.startsWith('idea.')) return 'ideas';
  if (permissionKey.startsWith('integrations.')) return 'integrations';
  if (permissionKey.startsWith('billing.')) return 'billing';
  if (permissionKey.startsWith('project.') || permissionKey.startsWith('folder.')) return 'projects';
  if (permissionKey.startsWith('task.') || permissionKey.startsWith('task_list.')) return 'tasks';
  return null;
}

