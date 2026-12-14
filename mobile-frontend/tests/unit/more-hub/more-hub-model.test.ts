/**
 * DEC-336: 5-tab layout, More hub model, new capabilities, module-driven Home order and
 * deep-link routing after Ideas/Directory moved into More and Projects became a tab.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES, evaluateCapability, organizationAnswerKey, type CapabilityId} from '../../../src/access/capabilities';
import {
  DEFAULT_DASHBOARD_PREFS,
  MODULE_SECTION_ORDER,
  effectiveSectionOrder,
  normalizeDashboardPrefs,
} from '../../../src/features/dashboards/useDashboardPrefs';
import {ADMIN_CAPABILITIES, buildMoreHub, filterMoreHub, type MoreGroup} from '../../../src/features/workspaces/moreHub';
import type {AppModule, ConfirmedScope} from '../../../src/features/workspaces/types';
import type {DeepLinkTarget} from '../../../src/infrastructure/deep-linking';
import {requiredCapabilityForTarget, routeForTarget} from '../../../src/navigation/targetRoutes';

function scope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set<string>(),
    enabledModules: ['tasks', 'projects', 'ideas', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals', 'reports', 'activity', 'clients', 'calendar'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

/** A plain MEMBER: own tasks, projects, approvals, ideas, attendance + leave self-service, HR self-service. */
const MEMBER_GRANTS = [
  'workspace.read',
  'task.read',
  'task.create',
  'task.update',
  'task_list.read',
  'project.read',
  'approval.read',
  'approval.submit',
  'idea.read',
  'attendance.view',
  'attendance.create',
  'leave.view',
  'leave.create',
  'hrms.view',
  'hrms.directory.view',
  'hrms.leave.view',
  'hrms.leave.apply',
  'hrms.payslips.self',
  'hrms.documents.view',
];

/** A workspace admin: everything a member has plus administration and team views. */
const ADMIN_GRANTS = [
  ...MEMBER_GRANTS,
  'workspace.update',
  'settings.update',
  'workspace.members.read',
  'employees.view',
  'departments.view',
  'invitation.read',
  'invitation.create',
  'workspace.roles.read',
  'billing.view',
  'attendance.manage',
  'attendance.approve',
  'workload.read',
  'analytics.read',
  'reports.view',
  'activity.view',
  'hrms.analytics.view',
  'hrms.leave.approve',
  'clients.read',
  'audit.read',
];

const NO_ORG_ANSWERS = new Map<string, 'allowed' | 'denied'>();

function hub(s: ConfirmedScope, activeModule: AppModule = 'tasks', answers = NO_ORG_ANSWERS): MoreGroup[] {
  return buildMoreHub({
    can: (id: CapabilityId) => evaluateCapability(id, s, answers),
    activeModule,
    isPersonal: s.isPersonal,
    hasOrganization: s.organizationId != null,
    receivedInvitations: 0,
  });
}

const keysOf = (groups: MoreGroup[], id: MoreGroup['id']): string[] => groups.find(g => g.id === id)?.items.map(i => i.key) ?? [];

describe('capabilities added for the More hub (DEC-336)', () => {
  it('workload.read follows the key workload.service.ts asserts', () => {
    expect(evaluateCapability('workload.read', scope({grants: new Set(['workload.view'])}), NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('workload.read', scope({grants: new Set(['workload.read'])}), NO_ORG_ANSWERS)).toBe('allowed');
  });

  it('billing.read: billing.view or billing.manage; personal workspace owner only; never for guests or non-owners', () => {
    expect(evaluateCapability('billing.read', scope({grants: new Set(['billing.manage'])}), NO_ORG_ANSWERS)).toBe('allowed');
    expect(evaluateCapability('billing.read', scope(), NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('billing.read', scope({isPersonal: true, organizationId: null, isOwner: true}), NO_ORG_ANSWERS)).toBe('allowed');
    expect(evaluateCapability('billing.read', scope({isPersonal: true, organizationId: null, isOwner: false}), NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('billing.read', scope({memberType: 'GUEST', grants: new Set(['billing.view'])}), NO_ORG_ANSWERS)).toBe('denied');
  });

  it('settings, clients, audit and calendar capabilities cite real permission keys', () => {
    const admin = scope({grants: new Set(ADMIN_GRANTS)});
    for (const id of ['settings.workspace', 'settings.tasks', 'clients.read', 'audit.read', 'calendar.read'] as const) {
      expect(evaluateCapability(id, admin, NO_ORG_ANSWERS)).toBe('allowed');
      expect(CAPABILITIES[id].source.length).toBeGreaterThan(10);
    }
    const member = scope({grants: new Set(MEMBER_GRANTS)});
    expect(evaluateCapability('settings.workspace', member, NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('clients.read', member, NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('calendar.read', member, NO_ORG_ANSWERS)).toBe('allowed');
    expect(evaluateCapability('calendar.read', scope({grants: new Set(['task.read']), enabledModules: ['tasks']}), NO_ORG_ANSWERS)).toBe('denied');
  });

  it('analytics.personal (GET /me/analytics) is denied to guests and external clients only', () => {
    expect(evaluateCapability('analytics.personal', scope(), NO_ORG_ANSWERS)).toBe('allowed');
    expect(evaluateCapability('analytics.personal', scope({memberType: 'GUEST'}), NO_ORG_ANSWERS)).toBe('denied');
    expect(evaluateCapability('analytics.personal', scope({memberType: 'CLIENT'}), NO_ORG_ANSWERS)).toBe('denied');
  });
});

describe('More hub: member persona', () => {
  const member = scope({grants: new Set(MEMBER_GRANTS)});

  it('has no Workspace administration group', () => {
    const groups = hub(member);
    expect(groups.some(g => g.id === 'admin')).toBe(false);
    for (const id of ADMIN_CAPABILITIES) {
      if (id === 'billing.read') {
        continue;
      }
      expect(evaluateCapability(id, member, NO_ORG_ANSWERS)).toBe('denied');
    }
  });

  it('reaches Directory through hrms.directory.view without employees.view', () => {
    const memberNoOrg = scope({grants: new Set(MEMBER_GRANTS), organizationId: null});
    const people = hub(memberNoOrg).find(g => g.id === 'people');
    const dir = people?.items.find(i => i.key === 'directory');
    expect(dir?.destination).toEqual({kind: 'more', screen: 'HrmsDirectory'});
  });

  it('keeps Directory hidden until organization Teams read access is explicitly allowed', () => {
    const teamsOnly = scope({grants: new Set(['workspace.read', 'task.read']), enabledModules: ['tasks']});
    // Fail-closed: unresolved organization answer never grants Directory access.
    expect(hub(teamsOnly).find(g => g.id === 'people')?.items.some(i => i.key === 'directory') ?? false).toBe(false);
    // Explicitly allowed Teams access exposes Directory targeting the teams tab only.
    const allowedTeams = new Map([[organizationAnswerKey('acc_1', 'org_1', 'directory.teams'), 'allowed' as const]]);
    const dir = hub(teamsOnly, 'tasks', allowedTeams).find(g => g.id === 'people')?.items.find(i => i.key === 'directory');
    expect(dir?.destination).toEqual({kind: 'more', screen: 'DirectoryHome', params: {segment: 'teams'}});
    // Once the server refused the Teams read, Directory is hidden again.
    const refused = new Map([[organizationAnswerKey('acc_1', 'org_1', 'directory.teams'), 'denied' as const]]);
    expect(hub(teamsOnly, 'tasks', refused).find(g => g.id === 'people')?.items.some(i => i.key === 'directory') ?? false).toBe(false);
  });

  it('keeps the TasksHome ••• utilities reachable from More', () => {
    expect(keysOf(hub(member), 'tasks')).toEqual(expect.arrayContaining(['task-inbox', 'templates']));
  });

  it('puts the active module first', () => {
    expect(hub(member, 'tasks')[0]).toMatchObject({id: 'tasks', title: 'Tasks shortcuts'});
    expect(hub(member, 'attendance')[0]).toMatchObject({id: 'attendance', title: 'Attendance shortcuts'});
    expect(hub(member, 'hrms')[0]).toMatchObject({id: 'people', title: 'HRMS shortcuts'});
  });

  it('shows the account group to everyone, with Switch workspace', () => {
    expect(keysOf(hub(member), 'account')).toEqual(
      expect.arrayContaining(['notifications', 'received-invitations', 'switch-workspace', 'account']),
    );
  });
});

describe('More hub: admin persona', () => {
  const admin = scope({grants: new Set(ADMIN_GRANTS), roleName: 'Admin'});

  it('lists invitations, roles, settings & modules, attendance settings, alerts & wallet and billing', () => {
    expect(keysOf(hub(admin), 'admin')).toEqual([
      'invite',
      'add-people',
      'sent-invitations',
      'roles',
      'workspace-settings',
      'attendance-settings',
      'alerts-wallet', // DEC-351 Notification Command Center
      'billing',
    ]);
  });

  it('uses the full Directory and the insights group', () => {
    const groups = hub(admin);
    expect(groups.find(g => g.id === 'people')?.items.find(i => i.key === 'directory')?.destination).toEqual({
      kind: 'more',
      screen: 'DirectoryHome',
      params: {segment: 'people'},
    });
    expect(keysOf(groups, 'insights')).toEqual(expect.arrayContaining(['analytics', 'workload', 'reports', 'hr-analytics']));
  });

  it('a guest admin-like grant set still gets no admin group', () => {
    expect(hub(scope({grants: new Set(ADMIN_GRANTS), memberType: 'GUEST'})).some(g => g.id === 'admin')).toBe(false);
  });

  it('search filters by title, subtitle and keywords', () => {
    const groups = hub(admin);
    expect(filterMoreHub(groups, 'permissions').flatMap(g => g.items.map(i => i.key))).toEqual(['roles']);
    expect(filterMoreHub(groups, 'zzz-nothing')).toEqual([]);
    expect(filterMoreHub(groups, '  ')).toHaveLength(groups.length);
  });
});

describe('Home section order follows the active module until the person reorders', () => {
  it('uses the module default for untouched prefs', () => {
    expect(effectiveSectionOrder(DEFAULT_DASHBOARD_PREFS, 'attendance')[0]).toBe('attendance');
    expect(effectiveSectionOrder(DEFAULT_DASHBOARD_PREFS, 'hrms')[0]).toBe('needs_you');
    expect(effectiveSectionOrder(DEFAULT_DASHBOARD_PREFS, 'tasks')).toEqual(MODULE_SECTION_ORDER.tasks);
  });

  it('keeps an order saved before DEC-336 as the person’s own', () => {
    const saved = normalizeDashboardPrefs({order: ['insights', 'glance', 'attendance', 'needs_you']});
    expect(saved.customOrder).toBe(true);
    expect(effectiveSectionOrder(saved, 'attendance')[0]).toBe('insights');
    expect(normalizeDashboardPrefs({order: DEFAULT_DASHBOARD_PREFS.order}).customOrder).toBe(false);
  });
});

describe('deep links after the tab change', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../../src/navigation/TenantNavigator.tsx'), 'utf8');

  function block(fn: string): string {
    const start = source.indexOf(`function ${fn}(`);
    expect(start).toBeGreaterThan(-1);
    const next = source.indexOf('\nfunction ', start + 10);
    const nextExport = source.indexOf('\nexport ', start + 10);
    const end = Math.min(...[next, nextExport].filter(i => i > -1));
    return source.slice(start, end);
  }
  const names = (text: string): Set<string> => new Set([...text.matchAll(/name="([A-Za-z]+)"/g)].map(m => m[1] as string));
  const moduleNames = names(block('moduleScreens'));
  const registered: Record<string, Set<string>> = {
    WorkspaceTab: new Set([...names(block('WorkspaceTabStack')), ...moduleNames]),
    TasksTab: names(block('TasksTabStack')),
    ApprovalsTab: names(block('ApprovalsTabStack')),
    ProjectsTab: names(block('ProjectsTabStack')),
    MoreTab: new Set([...names(block('MoreTabStack')), ...moduleNames]),
  };

  const targets: DeepLinkTarget[] = [
    {kind: 'approvals_home'},
    {kind: 'approval', approvalId: 'a1'},
    {kind: 'task', taskId: 't1', tab: 'comments'},
    {kind: 'ideas_home'},
    {kind: 'idea', ideaId: 'i1'},
    {kind: 'ai_home'},
    {kind: 'ai_tasks'},
    {kind: 'checklist_reviews'},
    {kind: 'analytics_home'},
    {kind: 'projects_home'},
    {kind: 'project', projectId: 'p1', tab: 'files'},
    {kind: 'workload_home'},
    ...(['home', 'history', 'calendar', 'team', 'approvals', 'crew', 'field', 'policy', 'requests', 'sync'] as const).map(
      tab => ({kind: 'attendance_home', tab}) as DeepLinkTarget,
    ),
    ...([undefined, 'approvals', 'conflicts', 'comp_off'] as const).map(tab => ({kind: 'leave_home', tab}) as DeepLinkTarget),
    ...([undefined, 'shifts', 'leave', 'policies', 'payslips', 'self_service', 'manager_hub'] as const).map(
      tab => ({kind: 'hrms_home', tab}) as DeepLinkTarget,
    ),
    {kind: 'tracking_self'},
    {kind: 'tracking_team'},
    {kind: 'reports_home'},
    {kind: 'report', reportId: 'r1'},
    {kind: 'notifications'},
    {kind: 'search', q: 'x'},
    {kind: 'my_work'},
    {kind: 'dashboard'},
    {kind: 'activity'},
  ];

  it.each(targets.map(t => [JSON.stringify(t), t] as const))('%s opens a registered screen', (_label, target) => {
    const r = routeForTarget(target, 'ws_1');
    expect(registered[r.tab]?.has(r.screen)).toBe(true);
  });

  it('registers exactly five tabs: Home, Tasks, Approvals, Projects, More', () => {
    const tabs = [...source.matchAll(/\{\s*name: '([A-Za-z]+Tab)', title: '([A-Za-z]+)'/g)].map(m => `${m[1]}:${m[2]}`);
    expect(tabs).toEqual(['WorkspaceTab:Home', 'TasksTab:Tasks', 'ApprovalsTab:Approvals', 'ProjectsTab:Projects', 'MoreTab:More']);
  });

  it('Ideas open in More and Projects in their own tab; detail params keep the target workspace', () => {
    expect(routeForTarget({kind: 'idea', ideaId: 'i1'}, 'ws_1')).toEqual({tab: 'MoreTab', screen: 'IdeaDetail', params: {ideaId: 'i1', workspaceId: 'ws_1'}});
    expect(routeForTarget({kind: 'project', projectId: 'p1', workspaceId: 'ws_9'}, 'ws_1')).toEqual({
      tab: 'ProjectsTab',
      screen: 'ProjectDetail',
      params: {projectId: 'p1', workspaceId: 'ws_9'},
    });
    expect(requiredCapabilityForTarget({kind: 'projects_home'})).toBe('projects.read');
    expect(requiredCapabilityForTarget({kind: 'ideas_home'})).toBe('ideas.read');
  });

  it('the router still refuses targets from another workspace and keeps the scope-keyed remount', () => {
    const router = block('TenantNavigator');
    expect(router).toContain('isDeepLinkInScope(target, scope.workspaceId)');
    expect(router).toContain('consumePendingTarget(scope.workspaceId)');
    const rootSource = fs.readFileSync(path.join(__dirname, '../../../src/navigation/index.tsx'), 'utf8');
    expect(rootSource).toMatch(/\$\{[^}]*accountId\}:\$\{[^}]*epoch\}/);
  });
});
