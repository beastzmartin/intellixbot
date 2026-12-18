import { evaluateRouteAccess } from '../workspace/route-access.ts';

export type CommandItemId =
  | 'new-task'
  | 'new-task-ai'
  | 'ask-ai-workspace'
  | 'toggle-theme'
  | 'nav-client-portal'
  | 'nav-my-workplace'
  | 'nav-dashboard'
  | 'nav-dashboards'
  | 'nav-tasks'
  | 'nav-inbox'
  | 'nav-today'
  | 'nav-upcoming'
  | 'nav-overdue'
  | 'nav-projects'
  | 'nav-calendar'
  | 'nav-clients'
  | 'nav-depts'
  | 'nav-teams'
  | 'nav-templates'
  | 'nav-people'
  | 'nav-approvals'
  | 'nav-reports'
  | 'nav-alerts-wallet'
  | 'nav-analytics'
  | 'nav-integrations'
  | 'nav-integrations-settings'
  | 'nav-attendance'
  | 'nav-attendance-ops'
  | 'nav-attendance-field'
  | 'nav-attendance-reports'
  | 'nav-leave'
  | 'nav-workspaces'
  | 'nav-organizations'
  | 'nav-archive'
  | 'nav-trash'
  | 'nav-settings-tasks'
  | 'nav-settings'
  | 'nav-billing'
  | 'nav-notifications'
  | 'nav-support'
  | 'nav-affiliate';

export interface CommandPaletteDescriptor {
  id: CommandItemId;
  group: 'Quick actions' | 'Navigation';
  label: string;
  path?: string;
  clientOnly?: boolean;
  requiresTaskCreate?: boolean;
  requiresAiTask?: boolean;
  requiresAiUse?: boolean;
  requiresWorkspace?: boolean;
  allowExternalClient?: boolean;
}

export const COMMAND_PALETTE_DESCRIPTORS: CommandPaletteDescriptor[] = [
  {
    id: 'new-task',
    group: 'Quick actions',
    label: 'Create new task',
    requiresTaskCreate: true,
    requiresWorkspace: true,
  },
  {
    id: 'new-task-ai',
    group: 'Quick actions',
    label: 'Create tasks with AI',
    requiresTaskCreate: true,
    requiresAiTask: true,
    requiresWorkspace: true,
  },
  {
    id: 'ask-ai-workspace',
    group: 'Quick actions',
    label: 'Ask AI workspace assistant',
    requiresAiUse: true,
    requiresWorkspace: true,
  },
  {
    id: 'toggle-theme',
    group: 'Quick actions',
    label: 'Toggle color theme',
    allowExternalClient: true,
  },
  { id: 'nav-client-portal', group: 'Navigation', label: 'Client portal', path: '/client-portal', clientOnly: true, allowExternalClient: true },
  { id: 'nav-my-workplace', group: 'Navigation', label: 'My workplace', path: '/my-workplace', requiresWorkspace: true },
  { id: 'nav-dashboard', group: 'Navigation', label: 'Dashboard', path: '/dashboard', requiresWorkspace: true },
  { id: 'nav-dashboards', group: 'Navigation', label: 'Custom dashboards', path: '/dashboards', requiresWorkspace: true },
  { id: 'nav-tasks', group: 'Navigation', label: 'My tasks', path: '/my-tasks', requiresWorkspace: true },
  { id: 'nav-inbox', group: 'Navigation', label: 'Inbox', path: '/inbox', requiresWorkspace: true },
  { id: 'nav-today', group: 'Navigation', label: 'Today', path: '/today', requiresWorkspace: true },
  { id: 'nav-upcoming', group: 'Navigation', label: 'Upcoming', path: '/upcoming', requiresWorkspace: true },
  { id: 'nav-overdue', group: 'Navigation', label: 'Overdue tasks', path: '/overdue', requiresWorkspace: true },
  { id: 'nav-projects', group: 'Navigation', label: 'Projects', path: '/projects', requiresWorkspace: true },
  { id: 'nav-calendar', group: 'Navigation', label: 'Calendar', path: '/calendar', requiresWorkspace: true },
  { id: 'nav-clients', group: 'Navigation', label: 'Clients', path: '/clients', requiresWorkspace: true },
  { id: 'nav-depts', group: 'Navigation', label: 'Departments', path: '/departments', requiresWorkspace: true },
  { id: 'nav-teams', group: 'Navigation', label: 'Teams', path: '/teams', requiresWorkspace: true },
  { id: 'nav-templates', group: 'Navigation', label: 'Templates', path: '/templates', requiresWorkspace: true },
  { id: 'nav-people', group: 'Navigation', label: 'Members & roles', path: '/people', requiresWorkspace: true },
  { id: 'nav-approvals', group: 'Navigation', label: 'Approvals', path: '/approvals', requiresWorkspace: true },
  { id: 'nav-analytics', group: 'Navigation', label: 'My analytics', path: '/analytics', requiresWorkspace: true },
  { id: 'nav-reports', group: 'Navigation', label: 'Reports & analytics', path: '/reports', requiresWorkspace: true },
  { id: 'nav-alerts-wallet', group: 'Navigation', label: 'Notification command center', path: '/alerts-wallet', requiresWorkspace: true },
  { id: 'nav-integrations', group: 'Navigation', label: 'Integrations', path: '/integrations', requiresWorkspace: true },
  { id: 'nav-integrations-settings', group: 'Navigation', label: 'Integration settings', path: '/integrations/settings', requiresWorkspace: true },
  { id: 'nav-attendance', group: 'Navigation', label: 'Attendance', path: '/attendance', requiresWorkspace: true },
  { id: 'nav-attendance-ops', group: 'Navigation', label: 'Attendance operations', path: '/attendance/operations', requiresWorkspace: true },
  { id: 'nav-attendance-field', group: 'Navigation', label: 'Field workforce', path: '/attendance/field', requiresWorkspace: true },
  { id: 'nav-attendance-reports', group: 'Navigation', label: 'HR reports', path: '/attendance/reports', requiresWorkspace: true },
  { id: 'nav-leave', group: 'Navigation', label: 'Leave management', path: '/leave', requiresWorkspace: true },
  { id: 'nav-workspaces', group: 'Navigation', label: 'Workspaces', path: '/workspaces', requiresWorkspace: true },
  { id: 'nav-organizations', group: 'Navigation', label: 'Organizations', path: '/organizations', requiresWorkspace: true },
  { id: 'nav-archive', group: 'Navigation', label: 'Archive', path: '/archive', requiresWorkspace: true },
  { id: 'nav-trash', group: 'Navigation', label: 'Trash', path: '/trash', requiresWorkspace: true },
  { id: 'nav-settings-tasks', group: 'Navigation', label: 'Tasks settings', path: '/settings/tasks', requiresWorkspace: true },
  { id: 'nav-settings', group: 'Navigation', label: 'Workspace settings', path: '/settings', requiresWorkspace: true },
  { id: 'nav-billing', group: 'Navigation', label: 'Billing & plan', path: '/billing', requiresWorkspace: true },
  { id: 'nav-notifications', group: 'Navigation', label: 'Notifications', path: '/notifications', allowExternalClient: true },
  { id: 'nav-support', group: 'Navigation', label: 'Support', path: '/support', allowExternalClient: true },
  { id: 'nav-affiliate', group: 'Navigation', label: 'Affiliate program', path: '/affiliate' },
];

export interface CommandPaletteFilterContext {
  query?: string;
  hasResolvedContext: boolean;
  hasActiveWorkspace: boolean;
  workspaceType?: string | null;
  memberType?: string | null;
  isExternalClientOnly?: boolean;
  isOwner?: boolean;
  enabledModules?: readonly string[] | null;
  memberModuleAccess?: Record<string, boolean> | null;
  workplaceAvailable?: boolean;
  canOpenAiTask?: boolean;
  canOpenAiAssistant?: boolean;
  hasPermission: (key: string) => boolean;
  hasWorkplacePermission?: (key: string) => boolean;
  isModuleEnabled: (moduleKey: string) => boolean;
}

export function isCommandDescriptorAuthorized(
  item: CommandPaletteDescriptor,
  ctx: CommandPaletteFilterContext,
): boolean {
  if (item.requiresWorkspace && (!ctx.hasResolvedContext || !ctx.hasActiveWorkspace)) {
    return false;
  }

  if (ctx.isExternalClientOnly) {
    if (!ctx.hasResolvedContext) return false;
    if (item.clientOnly || item.allowExternalClient) return true;
    if (item.path) {
      return evaluateRouteAccess({
        href: item.path,
        workspaceType: ctx.workspaceType,
        memberType: ctx.memberType,
        isExternalClientOnly: true,
        hasPermission: ctx.hasPermission,
        isModuleVisible: ctx.isModuleEnabled,
      }).allowed;
    }
    return false;
  }

  if (item.clientOnly) return false;

  if (item.requiresTaskCreate) {
    if (!ctx.hasResolvedContext || !ctx.hasActiveWorkspace) return false;
    if (!ctx.isModuleEnabled('tasks') || !ctx.hasPermission('task.create')) return false;
    const mType = (ctx.memberType || '').toUpperCase();
    if (mType === 'GUEST' || ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)) {
      return false;
    }
  }

  if (item.requiresAiTask) {
    if (!ctx.canOpenAiTask || !ctx.hasPermission('ai.use')) return false;
  }

  if (item.requiresAiUse) {
    const mType = (ctx.memberType || '').toUpperCase();
    const restricted =
      mType === 'GUEST' ||
      mType === 'PROJECT_COLLABORATOR' ||
      ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType);
    if (!ctx.canOpenAiAssistant || !ctx.hasPermission('ai.use') || restricted) return false;
  }

  if (item.path) {
    return evaluateRouteAccess({
      href: item.path,
      workspaceType: ctx.workspaceType,
      memberType: ctx.memberType,
      isExternalClientOnly: Boolean(ctx.isExternalClientOnly),
      isOwner: ctx.isOwner,
      enabledModules: ctx.enabledModules,
      memberModuleAccess: ctx.memberModuleAccess,
      workplaceAvailable: ctx.workplaceAvailable,
      hasPermission: ctx.hasPermission,
      hasWorkplacePermission: ctx.hasWorkplacePermission,
      isModuleVisible: ctx.isModuleEnabled,
    }).allowed;
  }

  return true;
}

export function filterAuthorizedCommandDescriptors(
  ctx: CommandPaletteFilterContext,
): CommandPaletteDescriptor[] {
  const q = (ctx.query || '').trim().toLowerCase();
  return COMMAND_PALETTE_DESCRIPTORS.filter((item) => {
    if (!isCommandDescriptorAuthorized(item, ctx)) return false;
    if (!q) return true;
    return item.label.toLowerCase().includes(q) || (item.path || '').toLowerCase().includes(q);
  });
}
