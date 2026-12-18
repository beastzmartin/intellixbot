/**
 * More hub model (DEC-336, follows DEC-326 nav rules and DEC-333 module switching).
 *
 * Pure: every row is decided by a capability from access/capabilities.ts (the same
 * 4-layer answer that gates requests), never by a role name. The active module
 * decides which group comes first. Destinations are existing screens only.
 */

import type {CapabilityId, CapabilityState} from '../../access/capabilities';
import type {IconName} from '../../design/components/Icon';
import type {AccountStackParamList, MoreStackParamList} from '../../navigation/types';

import type {AppModule} from './types';

type MoreScreenTarget = {
  [K in keyof MoreStackParamList]: {readonly kind: 'more'; readonly screen: K; readonly params?: MoreStackParamList[K]};
}[keyof MoreStackParamList];

/** Where a row goes. Tasks utilities open inside the Tasks tab, where their stack lives. */
export type MoreDestination =
  | MoreScreenTarget
  | {
      readonly kind: 'tasks';
      readonly screen: 'TaskInbox' | 'SavedViews' | 'TaskTemplates' | 'ChecklistReview' | 'TaskArchive' | 'TaskTrash' | 'TasksHome';
      readonly params?: {compose?: boolean | undefined};
    }
  | {readonly kind: 'switcher'}
  | {readonly kind: 'account'; readonly screen: keyof AccountStackParamList};

export interface MoreItem {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: IconName;
  readonly keywords?: ReadonlyArray<string>;
  readonly meta?: string;
  readonly destination: MoreDestination;
}

export type MoreGroupId = 'tasks' | 'productivity' | 'workplace' | 'attendance' | 'inventory' | 'people' | 'insights' | 'admin' | 'account';

export interface MoreGroup {
  readonly id: MoreGroupId;
  readonly title: string;
  readonly items: ReadonlyArray<MoreItem>;
}

export interface MoreHubContext {
  readonly can: (id: CapabilityId) => CapabilityState;
  readonly activeModule: AppModule;
  readonly isPersonal: boolean;
  readonly hasOrganization: boolean;
  readonly receivedInvitations: number;
}

const MODULE_GROUP: Record<AppModule, MoreGroupId> = {tasks: 'tasks', attendance: 'attendance', hrms: 'people'};
const MODULE_LABEL: Record<AppModule, string> = {tasks: 'Tasks', attendance: 'Attendance', hrms: 'HRMS'};

/** Capabilities that open the Workspace administration group. Members hold none of them. */
export const ADMIN_CAPABILITIES: ReadonlyArray<CapabilityId> = [
  'invitations.create',
  'invitations.sent',
  'roles.read',
  'settings.workspace',
  'attendance.settings',
  'billing.read',
  'people.add',
  'notifications.commandCenter',
];

export function buildMoreHub(ctx: MoreHubContext): MoreGroup[] {
  const ok = (id: CapabilityId): boolean => ctx.can(id) === 'allowed';
  const anyOk = (...ids: CapabilityId[]): boolean => ids.some(ok);
  const groups = new Map<MoreGroupId, MoreItem[]>();
  const add = (group: MoreGroupId, when: boolean, item: MoreItem): void => {
    if (!when) {
      return;
    }
    const list = groups.get(group) ?? [];
    list.push(item);
    groups.set(group, list);
  };

  // ---------------------------------------------------------------- Tasks tools (the TasksHome ••• menu, same capabilities)
  add('tasks', ok('tasks.inbox'), {key: 'task-inbox', title: 'Task inbox', subtitle: 'Quick captures waiting to be sorted', icon: 'inbox', destination: {kind: 'tasks', screen: 'TaskInbox'}});
  add('tasks', ok('views.read'), {key: 'saved-views', title: 'Saved views', subtitle: 'Your filters and task presets', icon: 'layers', keywords: ['custom views', 'filters'], destination: {kind: 'tasks', screen: 'SavedViews'}});
  add('tasks', ok('templates.read'), {key: 'templates', title: 'Task templates', subtitle: 'Reusable tasks and checklists', icon: 'list', destination: {kind: 'tasks', screen: 'TaskTemplates'}});
  add('tasks', ok('checklist.reviewQueue'), {key: 'checklist-review', title: 'Checklist reviews', subtitle: 'Proof waiting for your review', icon: 'check-circle', destination: {kind: 'tasks', screen: 'ChecklistReview'}});
  add('tasks', ok('ai.tasks'), {key: 'ai-tasks', title: 'Create tasks with AI', subtitle: 'Opens New task: type or speak, AI fills it in', icon: 'sparkles', destination: {kind: 'tasks', screen: 'TasksHome', params: {compose: true}}});
  add('tasks', ok('tasks.archiveView'), {key: 'archive', title: 'Archive', subtitle: 'Archived tasks you can restore', icon: 'folder', destination: {kind: 'tasks', screen: 'TaskArchive'}});
  add('tasks', ok('tasks.trashView'), {key: 'trash', title: 'Trash', subtitle: 'Deleted tasks', icon: 'trash', destination: {kind: 'tasks', screen: 'TaskTrash'}});

  // ---------------------------------------------------------------- Productivity
  add('productivity', true, {key: 'my-work', title: 'My Work', subtitle: 'Your tasks across every workspace', icon: 'check', destination: {kind: 'more', screen: 'MyWork'}});
  add('productivity', ok('search.read'), {key: 'search', title: 'Search', subtitle: 'Tasks, projects and people', icon: 'search', destination: {kind: 'more', screen: 'Search'}});
  add('productivity', ok('ideas.read'), {key: 'ideas', title: 'Ideas', subtitle: 'Capture, vote and turn ideas into tasks', icon: 'sparkles', keywords: ['innovation', 'suggestions'], destination: {kind: 'more', screen: 'IdeasHome'}});
  add('productivity', anyOk('ai.use', 'ai.read'), {key: 'ai', title: 'AI assistant', subtitle: 'Writing help, AI usage and credits', icon: 'sparkles', destination: {kind: 'more', screen: 'AiAssistant'}});
  add('productivity', ok('ai.use'), {key: 'ai-ask', title: 'Ask about my work', subtitle: 'Questions about your tasks, deadlines and attendance', icon: 'message', keywords: ['ai chat', 'assistant', 'question'], destination: {kind: 'more', screen: 'AiAsk'}});
  add('productivity', ok('activity.feed'), {key: 'activity', title: 'Activity feed', subtitle: 'What changed, with filters and export', icon: 'activity', destination: {kind: 'more', screen: 'ActivityFeed'}});

  // ---------------------------------------------------------------- My Workplace (Employee Self-Service — never requires hrms.view)
  add('workplace', ok('workplace.home'), {
    key: 'my-workplace',
    title: 'My Workplace',
    subtitle: 'Profile, attendance, leave, payslips, requests & helpdesk',
    icon: 'briefcase',
    keywords: ['self service', 'my workplace', 'employee', 'requests'],
    destination: {kind: 'more', screen: 'MyWorkplace'},
  });
  add('workplace', ok('workplace.requests'), {
    key: 'my-workplace-requests',
    title: 'My requests & approvals',
    subtitle: 'Leave, regularization, WFH, OT, expenses & ticket status',
    icon: 'list-checks',
    keywords: ['requests', 'approvals', 'wfh', 'regularization'],
    destination: {kind: 'more', screen: 'MyWorkplace', params: {section: 'requests'}},
  });
  add('workplace', ok('workplace.payslips'), {
    key: 'my-workplace-payslips',
    title: 'My payslips & tax',
    subtitle: 'Published pay statements and declarations',
    icon: 'file-text',
    keywords: ['payslips', 'salary', 'tax'],
    destination: {kind: 'more', screen: 'MyWorkplace', params: {section: 'payslips'}},
  });
  add('workplace', ok('workplace.policies'), {
    key: 'my-workplace-policies',
    title: 'Company policies',
    subtitle: 'Handbooks and acknowledgments',
    icon: 'shield',
    keywords: ['policies', 'handbook'],
    destination: {kind: 'more', screen: 'MyWorkplace', params: {section: 'policies'}},
  });
  add('workplace', anyOk('workplace.helpdesk', 'workplace.grievances'), {
    key: 'my-workplace-support',
    title: 'Helpdesk & grievances',
    subtitle: 'Support tickets and confidential reporting',
    icon: 'info',
    keywords: ['helpdesk', 'ticket', 'grievance'],
    destination: {kind: 'more', screen: 'MyWorkplace', params: {section: ok('workplace.helpdesk') ? 'helpdesk' : 'grievances'}},
  });

  // ---------------------------------------------------------------- Inventory (Master Prompt 05; only where the inventory module is on)
  add('inventory', ok('inventory.stock'), {key: 'inventory-stock', title: 'Stock', subtitle: 'Balances, low stock, receive, issue and adjust', icon: 'layers', keywords: ['inventory', 'warehouse', 'stock on hand', 'receive', 'issue'], destination: {kind: 'more', screen: 'InventoryStock'}});
  add('inventory', ok('inventory.ledger'), {key: 'inventory-movements', title: 'Stock movements', subtitle: 'Every receipt, issue and adjustment', icon: 'activity', keywords: ['ledger', 'history'], destination: {kind: 'more', screen: 'InventoryMovements'}});
  add('inventory', ok('inventory.scan'), {key: 'inventory-scan', title: 'Scan', subtitle: 'Look up items, locations and requests by code', icon: 'search', keywords: ['barcode', 'qr', 'scanner', 'inventory'], destination: {kind: 'more', screen: 'InventoryScan'}});
  add('inventory', ok('inventory.materials'), {key: 'inventory-materials', title: 'My materials', subtitle: 'Requests, handovers and what you hold', icon: 'layers', keywords: ['material request', 'stock', 'inventory'], destination: {kind: 'more', screen: 'InventoryMyMaterials'}});
  add('inventory', ok('inventory.materials'), {key: 'inventory-offline', title: 'Offline work', subtitle: 'Entries saved on this phone and their status', icon: 'clock', keywords: ['sync', 'offline', 'pending'], destination: {kind: 'more', screen: 'InventoryOfflineWork'}});

  // ---------------------------------------------------------------- Attendance, leave & field
  add('attendance', ok('attendance.view'), {key: 'attendance', title: 'My attendance', subtitle: 'Check in, breaks and today’s shift', icon: 'clock', keywords: ['punch', 'check in'], destination: {kind: 'more', screen: 'Attendance'}});
  add('attendance', ok('attendance.view'), {key: 'attendance-calendar', title: 'Attendance calendar', subtitle: 'Days, punches and corrections', icon: 'calendar', destination: {kind: 'more', screen: 'AttendanceHistory'}});
  add('attendance', ok('attendance.view'), {key: 'attendance-requests', title: 'Attendance requests', subtitle: 'Corrections, overtime and remote work', icon: 'file-text', destination: {kind: 'more', screen: 'AttendanceRequests'}});
  add('attendance', anyOk('attendance.ops', 'attendance.field', 'attendance.team'), {key: 'team-attendance', title: 'Team attendance', subtitle: 'Command center, crew and field roll call', icon: 'users', destination: {kind: 'more', screen: 'TeamAttendance'}});
  add('attendance', ok('leave.view'), {key: 'leave', title: 'My leave', subtitle: 'Balances and requests', icon: 'calendar', destination: {kind: 'more', screen: 'Leave'}});
  add('attendance', ok('leave.decide') || anyOk('leave.approve', 'leave.reject'), {key: 'leave-approvals', title: 'Leave approvals', subtitle: 'Review pending leave requests', icon: 'check', destination: {kind: 'more', screen: 'LeaveApprovals'}});
  add('attendance', ok('hrms.shifts'), {key: 'shifts', title: 'Shifts & schedules', subtitle: 'Roster, open shifts and holidays', icon: 'calendar', keywords: ['roster'], destination: {kind: 'more', screen: 'HrmsShifts'}});
  add('attendance', ok('locationIntel.self'), {key: 'my-tracking', title: 'My location tracking', subtitle: 'Status, policy and recorded visits', icon: 'pin', destination: {kind: 'more', screen: 'MyTracking'}});
  add('attendance', ok('locationIntel.live'), {key: 'team-location', title: 'Team locations', subtitle: 'Live status across field members', icon: 'compass', destination: {kind: 'more', screen: 'TeamLocation'}});

  // ---------------------------------------------------------------- People & HR: self-service, directory, manager/HR ops
  // Directory sections are evaluated strictly (`=== 'allowed'`); unresolved organization
  // grants never unlock Teams, and Teams access never unlocks People or Departments.
  const canPeople = ok('directory.people');
  const canDepartments = ok('directory.departments');
  const canTeams = ctx.hasOrganization && ok('directory.teams');
  const directoryAvailable = canPeople || canDepartments || canTeams;
  if (directoryAvailable) {
    const allowedLabels = [
      ...(canPeople ? ['People'] : []),
      ...(canDepartments ? ['departments'] : []),
      ...(canTeams ? ['teams'] : []),
    ];
    const [firstLabel = '', secondLabel = ''] = allowedLabels;
    const capFirst = firstLabel === '' ? '' : `${firstLabel.charAt(0).toUpperCase()}${firstLabel.slice(1)}`;
    const subtitle = allowedLabels.length === 1
      ? capFirst
      : allowedLabels.length === 2
        ? `${capFirst} and ${secondLabel}`
        : 'People, departments and teams';
    const defaultSegment = canPeople ? 'people' : canDepartments ? 'departments' : 'teams';
    add('people', true, {
      key: 'directory',
      title: 'Directory',
      subtitle,
      icon: 'users',
      keywords: [
        ...(canPeople ? ['people', 'colleagues'] : []),
        ...(canDepartments ? ['departments'] : []),
        ...(canTeams ? ['team', 'teams'] : []),
      ],
      destination: {kind: 'more', screen: 'DirectoryHome', params: {segment: defaultSegment}},
    });
    // Departments get their own way in: heads, open and overdue work, and assigning a task
    add('people', canDepartments, {key: 'departments', title: 'Departments', subtitle: 'Departments, heads and their open work', icon: 'building', keywords: ['department', 'workload'], destination: {kind: 'more', screen: 'DirectoryHome', params: {segment: 'departments'}}});
  } else {
    add('people', ok('hrms.directory'), {key: 'directory', title: 'Directory', subtitle: 'Find colleagues and their roles', icon: 'users', keywords: ['team', 'people', 'colleagues'], destination: {kind: 'more', screen: 'HrmsDirectory'}});
  }
  add('people', ok('hrms.selfService'), {key: 'hr-portal', title: 'My HR portal', subtitle: 'Profile, leave, payslips and requests', icon: 'user', keywords: ['self service'], destination: {kind: 'more', screen: 'HrmsSelfService'}});
  add('people', ok('hrms.managerHub'), {key: 'manager-hub', title: 'Manager hub', subtitle: 'Approvals and your team at a glance', icon: 'briefcase', destination: {kind: 'more', screen: 'HrmsManagerHub'}});
  add('people', ok('hrms.view'), {key: 'hrms-home', title: 'HRMS overview', subtitle: 'Workforce figures and HR modules', icon: 'briefcase', keywords: ['hrms hub'], destination: {kind: 'more', screen: 'HrmsHome'}});
  add('people', ok('hrms.leave'), {key: 'hrms-leave', title: 'Leave & balances', subtitle: 'Apply, track and plan leave', icon: 'calendar', destination: {kind: 'more', screen: 'HrmsLeave'}});
  add('people', ok('hrms.payslipsSelf'), {key: 'payslips', title: 'Payslips', subtitle: 'Monthly pay statements', icon: 'file-text', keywords: ['salary', 'pay'], destination: {kind: 'more', screen: 'HrmsPayslips'}});
  add('people', ok('hrms.documents'), {key: 'hr-documents', title: 'Employee documents', subtitle: 'Contracts, acknowledgments and expiry', icon: 'folder', destination: {kind: 'more', screen: 'HrmsDocuments'}});
  add('people', ok('hrms.policies'), {key: 'policies', title: 'Workforce policies', subtitle: 'Rules that apply to you', icon: 'shield', destination: {kind: 'more', screen: 'HrmsPolicies'}});
  add('people', anyOk('hrms.expensesApply', 'hrms.expensesApprove'), {key: 'expenses', title: 'Expenses & loans', subtitle: 'Claims and advances', icon: 'file-text', destination: {kind: 'more', screen: 'HrmsExpenses'}});
  add('people', ok('hrms.helpdesk'), {key: 'helpdesk', title: 'HR helpdesk', subtitle: 'Tickets and grievances', icon: 'info', destination: {kind: 'more', screen: 'HrmsHelpdesk'}});
  add('people', ok('hrms.performance'), {key: 'performance', title: 'Performance', subtitle: 'Reviews and goals', icon: 'star', destination: {kind: 'more', screen: 'HrmsPerformance'}});
  add('people', anyOk('hrms.learning', 'hrms.assets'), {key: 'learning', title: 'Learning & assets', subtitle: 'Programs and assigned equipment', icon: 'layers', destination: {kind: 'more', screen: 'HrmsLearningAssets'}});
  add('people', ok('hrms.onboarding'), {key: 'onboarding', title: 'Onboarding', subtitle: 'Plans for new joiners', icon: 'user', destination: {kind: 'more', screen: 'HrmsOnboarding'}});
  add('people', anyOk('hrms.leaveApprove', 'hrms.workforceApprove', 'hrms.expensesApprove'), {key: 'hr-approvals', title: 'HR approvals', subtitle: 'Leave, workforce and expense decisions', icon: 'check', destination: {kind: 'more', screen: 'HrmsApprovals'}});
  // Organization capabilities are learned from the server (unresolved until first asked), so only a known denial hides it.
  add('people', ctx.hasOrganization && ctx.can('organization.read') !== 'denied', {key: 'organization', title: 'Organization', subtitle: 'Members, workspaces, departments and teams', icon: 'building', keywords: ['company', 'members', 'org'], destination: {kind: 'more', screen: 'OrganizationHub'}});
  if (ok('hrms.org')) {
    add('people', true, {key: 'org-chart', title: 'Organization chart', subtitle: 'Reporting lines and departments', icon: 'building', destination: {kind: 'more', screen: 'HrmsOrgChart'}});
  } else {
    add('people', ok('hierarchy.read'), {key: 'org-chart', title: 'Organization chart', subtitle: 'Reporting lines and departments', icon: 'building', destination: {kind: 'more', screen: 'OrgChart'}});
  }

  // ---------------------------------------------------------------- Dashboards & reports
  add('insights', ok('approvals.reports'), {key: 'approval-reports', title: 'Approval reports', subtitle: 'Volumes, overdue, turnaround and approvers', icon: 'chart', keywords: ['sla', 'approvals'], destination: {kind: 'more', screen: 'ApprovalReports'}});
  add('insights', ok('automations.read'), {key: 'automations', title: 'Automations', subtitle: 'Rules, runs and plan usage', icon: 'repeat', keywords: ['quick rules', 'workflow', 'automation'], destination: {kind: 'more', screen: 'Automations'}});
  add('insights', ok('dashboard.read'), {key: 'dashboard', title: 'Dashboard', subtitle: 'Full workspace overview and widgets', icon: 'board', destination: {kind: 'more', screen: 'Dashboard'}});
  // Personal analytics needs only a signed-in non-guest/non-client member (analytics.service.ts); team/project/org analytics require analytics.read.
  add('insights', ok('analytics.personal') || ok('analytics.read'), {key: 'analytics', title: 'Analytics', subtitle: 'Personal, project and team figures', icon: 'chart', destination: {kind: 'more', screen: 'Analytics'}});
  add('insights', ok('workload.read'), {key: 'workload', title: 'Team workload', subtitle: 'Open tasks and capacity per person', icon: 'users', destination: {kind: 'more', screen: 'Workload'}});
  add('insights', ok('reports.access'), {key: 'reports', title: 'Reports', subtitle: 'Generate, view and share reports', icon: 'file-text', destination: {kind: 'more', screen: 'Reports'}});
  add('insights', ok('hrms.analytics'), {key: 'hr-analytics', title: 'HR analytics', subtitle: 'Headcount, attrition and attendance trends', icon: 'chart', destination: {kind: 'more', screen: 'HrmsAnalytics'}});

  // ---------------------------------------------------------------- Workspace administration (admin capabilities only)
  add('admin', ok('invitations.create'), {key: 'invite', title: 'Invite someone', subtitle: 'Send a member or collaborator invite', icon: 'plus', destination: {kind: 'more', screen: 'InviteCreate'}});
  add('admin', ok('people.add'), {key: 'add-people', title: 'Add people', subtitle: 'Create accounts or import a list', icon: 'users', destination: {kind: 'more', screen: 'AddPeople'}});
  add('admin', ok('invitations.sent'), {key: 'sent-invitations', title: 'Sent invitations', subtitle: 'Track and resend pending invites', icon: 'mail', destination: {kind: 'more', screen: 'Invitations', params: {initialTab: 'sent'}}});
  add('admin', ok('roles.read'), {key: 'roles', title: 'Roles', subtitle: 'Roles members can hold in this workspace', icon: 'shield', keywords: ['permissions'], destination: {kind: 'more', screen: 'WorkspaceRoles'}});
  add('admin', ok('settings.workspace'), {key: 'workspace-settings', title: 'Workspace settings & modules', subtitle: 'Enabled modules and what is managed on the web', icon: 'sliders', keywords: ['modules', 'settings'], destination: {kind: 'more', screen: 'WorkspaceModules'}});
  add('admin', ok('attendance.settings'), {key: 'attendance-settings', title: 'Attendance settings', subtitle: 'Check-in methods and verification rules', icon: 'clock', destination: {kind: 'more', screen: 'AttendanceSettingsSummary'}});
  add('admin', ok('notifications.commandCenter') && !ctx.isPersonal, {
    key: 'alerts-wallet',
    title: 'Alerts & wallet',
    subtitle: 'Wallet spend, senders, alerts and failed deliveries',
    icon: 'bell',
    keywords: ['notification command center', 'whatsapp', 'email', 'low balance', 'spend', 'sender'],
    destination: {kind: 'more', screen: 'NotificationCommandCenter'},
  });
  add('admin', ok('notifications.logs') && !ctx.isPersonal, {key: 'notification-deliveries', title: 'Delivery center', subtitle: 'Every notification sent, its status and retries', icon: 'activity', keywords: ['delivery log', 'failed notifications', 'retry', 'whatsapp', 'email', 'push'], destination: {kind: 'more', screen: 'NotificationDeliveries'}});
  add('admin', ok('notifications.logs') && !ctx.isPersonal, {key: 'notification-analytics', title: 'Notification analytics', subtitle: 'Volume, delivery, errors and wallet use', icon: 'chart', keywords: ['notification report', 'delivery rate'], destination: {kind: 'more', screen: 'NotificationAnalytics'}});
  add('admin', ok('billing.read') && !ctx.isPersonal, {key: 'billing', title: 'Billing & plan', subtitle: 'Plan, seats, invoices and AI credits', icon: 'key', destination: {kind: 'more', screen: 'Billing'}});

  // ---------------------------------------------------------------- Account & notifications (everyone)
  add('account', ok('integrations.hub'), {key: 'integrations', title: 'Integrations', subtitle: 'Google Calendar, WhatsApp, email and MCP connections', icon: 'link', keywords: ['connections', 'google calendar', 'smtp', 'mcp', 'whatsapp', 'connected apps'], destination: {kind: 'more', screen: 'IntegrationsHub'}});
  add('account', true, {key: 'notifications', title: 'Notifications', subtitle: 'Everything that mentions or needs you', icon: 'bell', destination: {kind: 'more', screen: 'Inbox'}});
  add('account', true, {key: 'notification-settings', title: 'Notification settings', subtitle: 'Channels and quiet hours', icon: 'sliders', destination: {kind: 'more', screen: 'NotificationSettings'}});
  add('account', true, {
    key: 'received-invitations',
    title: 'Invitations',
    subtitle: 'Workspace invitations sent to you',
    icon: 'inbox',
    ...(ctx.receivedInvitations > 0 ? {meta: String(ctx.receivedInvitations)} : {}),
    destination: {kind: 'more', screen: 'Invitations', params: {initialTab: 'received'}},
  });
  add('account', true, {key: 'switch-workspace', title: 'Switch workspace', subtitle: 'Change the active workspace', icon: 'layers', destination: {kind: 'switcher'}});
  add('account', ok('billing.read') && ctx.isPersonal, {key: 'billing', title: 'Billing & plan', subtitle: 'Free personal plan', icon: 'key', destination: {kind: 'account', screen: 'Billing'}});
  add('account', true, {key: 'account', title: 'Account & security', subtitle: 'Profile, sign-in methods and devices', icon: 'user', destination: {kind: 'account', screen: 'AccountSecurity'}});

  const titles: Record<MoreGroupId, string> = {
    tasks: 'Task tools',
    productivity: 'Productivity',
    workplace: 'My Workplace',
    attendance: 'Attendance, leave & field',
    inventory: 'Inventory',
    people: 'People & HR',
    insights: 'Dashboards & reports',
    admin: 'Workspace administration',
    account: 'Account & notifications',
  };
  const first = MODULE_GROUP[ctx.activeModule];
  const order: MoreGroupId[] = [first, ...(['productivity', 'workplace', 'tasks', 'attendance', 'inventory', 'people', 'insights', 'admin', 'account'] as const).filter(g => g !== first)];
  return order
    .map(id => ({
      id,
      title: id === first ? `${MODULE_LABEL[ctx.activeModule]} shortcuts` : titles[id],
      items: groups.get(id) ?? [],
    }))
    .filter(g => g.items.length > 0);
}

/** Case-insensitive match on title, subtitle and keywords; groups with no match drop out. */
export function filterMoreHub(groups: ReadonlyArray<MoreGroup>, query: string): MoreGroup[] {
  const q = query.trim().toLowerCase();
  if (q.length === 0) {
    return [...groups];
  }
  return groups
    .map(g => ({
      ...g,
      items: g.items.filter(i => [i.title, i.subtitle, ...(i.keywords ?? [])].some(t => t.toLowerCase().includes(q))),
    }))
    .filter(g => g.items.length > 0);
}

const RECENT_MORE_MAX = 4;

interface RecentStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

const recentMoreKey = (accountId: string, workspaceId: string): string => `@atmp/more_recent/v1/${accountId}/${workspaceId}`;

/**
 * Recently opened More destinations, kept on this device per account and workspace. Only item keys are
 * stored; they are resolved against the hub the person can see right now, so a destination they lost
 * access to disappears instead of showing as a dead shortcut.
 */
export class RecentMoreItems {
  constructor(private readonly store: RecentStore) {}

  async list(accountId: string, workspaceId: string): Promise<string[]> {
    try {
      const raw = await this.store.getItem(recentMoreKey(accountId, workspaceId));
      const parsed: unknown = raw != null ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length <= 80).slice(0, RECENT_MORE_MAX) : [];
    } catch {
      return [];
    }
  }

  async add(accountId: string, workspaceId: string, key: string): Promise<string[]> {
    const next = [key, ...(await this.list(accountId, workspaceId)).filter(k => k !== key)].slice(0, RECENT_MORE_MAX);
    await this.store.setItem(recentMoreKey(accountId, workspaceId), JSON.stringify(next)).catch(() => undefined);
    return next;
  }
}

/** The recent keys that are still visible items, in recency order. */
export function resolveRecentMoreItems(groups: ReadonlyArray<MoreGroup>, keys: ReadonlyArray<string>): MoreItem[] {
  const byKey = new Map<string, MoreItem>();
  for (const g of groups) {
    for (const i of g.items) {
      byKey.set(i.key, i);
    }
  }
  return keys.map(k => byKey.get(k)).filter((i): i is MoreItem => i != null);
}
