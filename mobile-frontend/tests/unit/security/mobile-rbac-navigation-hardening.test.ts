import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  evaluateCapability,
  organizationAnswerKey,
  type CapabilityId,
  type OrganizationAnswers,
} from '../../../src/access/capabilities';
import * as attendanceApi from '../../../src/features/attendance/api';
import {replayAttendancePunch} from '../../../src/features/attendance/attendanceOfflineService';
import {evaluateVerificationRequirements} from '../../../src/features/attendance/verification';
import * as projectsApi from '../../../src/features/projects/api';
import {
  replayMilestoneStatus,
  replayProjectComment,
} from '../../../src/features/projects/projectOfflineService';
import * as collabApi from '../../../src/features/tasks/api/collaboration';
import * as unit11Api from '../../../src/features/tasks/api/unit11';
import {
  replayChecklistReorder,
  replayChecklistToggle,
} from '../../../src/features/tasks/collab/checklistOfflineService';
import {
  replayTaskComment,
  replayTaskPatch,
} from '../../../src/features/tasks/collab/taskOfflineService';
import {buildMoreHub} from '../../../src/features/workspaces/moreHub';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {
  isDeepLinkInScope,
  parseDeepLink,
  type DeepLinkTarget,
} from '../../../src/infrastructure/deep-linking/deepLinkParser';
import {outboxQueue} from '../../../src/infrastructure/offline/outboxQueue';
import {offlineSyncEngine} from '../../../src/infrastructure/offline/syncEngine';
import {
  extractActiveRouteChain,
  isRouteAuthorized,
  needsNavigationRecovery,
} from '../../../src/navigation/navigationRecovery';
import {
  requiredCapabilitiesForTarget,
  routeForTarget,
} from '../../../src/navigation/targetRoutes';

const EMPTY_ANSWERS: OrganizationAnswers = new Map();

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Engineering',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme Corp',
    memberType: 'MEMBER',
    roleName: 'Member',
    grants: new Set(['workspace.read', 'task.read']),
    enabledModules: ['tasks', 'projects', 'attendance', 'hrms', 'approvals'],
    memberModuleAccess: {
      tasks: true,
      projects: true,
      attendance: true,
      hrms: true,
      approvals: true,
    },
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

describe('Mobile capability evaluation & Directory isolation', () => {
  it('never treats unresolved organization capabilities as allowed', () => {
    const scope = makeScope();

    expect(evaluateCapability('directory.teams', scope, EMPTY_ANSWERS)).toBe('unresolved');
    expect(evaluateCapability('invitations.organization', scope, EMPTY_ANSWERS)).toBe('unresolved');
    expect(evaluateCapability('teams.update', scope, EMPTY_ANSWERS)).toBe('unresolved');
    expect(evaluateCapability('teams.archive', scope, EMPTY_ANSWERS)).toBe('unresolved');
    expect(evaluateCapability('teams.members', scope, EMPTY_ANSWERS)).toBe('unresolved');

    const deniedAnswers: OrganizationAnswers = new Map([
      [organizationAnswerKey('acc_1', 'org_1', 'directory.teams'), 'denied'],
    ]);
    expect(evaluateCapability('directory.teams', scope, deniedAnswers)).toBe('denied');
  });

  it('keeps directory.teams isolated so it never unlocks People or Departments', () => {
    const scope = makeScope();
    const answers: OrganizationAnswers = new Map([
      [organizationAnswerKey('acc_1', 'org_1', 'directory.teams'), 'allowed'],
      [organizationAnswerKey('acc_1', 'org_1', 'directory.people'), 'denied'],
    ]);

    expect(evaluateCapability('directory.teams', scope, answers)).toBe('allowed');
    expect(evaluateCapability('directory.people', scope, answers)).toBe('denied');
    expect(evaluateCapability('directory.departments', scope, answers)).toBe('denied');

    const groups = buildMoreHub({
      can: id => evaluateCapability(id, scope, answers),
      activeModule: scope.activeModule ?? 'tasks',
      isPersonal: scope.isPersonal,
      hasOrganization: scope.organizationId != null,
      receivedInvitations: 0,
    });
    const dirItem = groups
      .find(g => g.id === 'people')
      ?.items.find(i => i.key === 'directory');
    expect(dirItem?.destination).toEqual({
      kind: 'more',
      screen: 'DirectoryHome',
      params: {segment: 'teams'},
    });
  });

  it('excludes global search for external clients and custom dashboards for guests/clients', () => {
    const externalClient = makeScope({
      grants: new Set(['workspace.read', 'search.read', 'dashboard.view', 'dashboard.manage']),
      memberType: 'EXTERNAL_CLIENT',
    });
    expect(evaluateCapability('search.read', externalClient, EMPTY_ANSWERS)).toBe('denied');
    expect(evaluateCapability('dashboard.custom', externalClient, EMPTY_ANSWERS)).toBe('denied');

    const guest = makeScope({
      grants: new Set(['workspace.read', 'dashboard.view', 'dashboard.manage']),
      memberType: 'GUEST',
    });
    expect(evaluateCapability('dashboard.custom', guest, EMPTY_ANSWERS)).toBe('denied');
  });
});

describe('Deep-link parsing, target capability gates, and scope matching', () => {
  const cases: ReadonlyArray<{
    url: string;
    expectedKind: DeepLinkTarget['kind'];
    requiredAny: ReadonlyArray<CapabilityId>;
    expectedRoute: string;
  }> = [
    {
      url: 'atmp://attendance/field',
      expectedKind: 'attendance_home',
      requiredAny: ['attendance.field'],
      expectedRoute: 'TeamAttendance',
    },
    {
      url: 'atmp://attendance/operations',
      expectedKind: 'attendance_home',
      requiredAny: ['attendance.ops'],
      expectedRoute: 'TeamAttendance',
    },
    {
      url: 'atmp://attendance/team',
      expectedKind: 'attendance_home',
      requiredAny: ['attendance.team'],
      expectedRoute: 'TeamAttendance',
    },
    {
      url: 'atmp://leave/reject',
      expectedKind: 'leave_home',
      requiredAny: ['leave.reject'],
      expectedRoute: 'LeaveApprovals',
    },
    {
      url: 'atmp://hrms/manager',
      expectedKind: 'hrms_home',
      requiredAny: ['hrms.managerHub'],
      expectedRoute: 'HrmsManagerHub',
    },
    {
      url: 'atmp://hrms/me',
      expectedKind: 'hrms_home',
      requiredAny: ['hrms.selfService'],
      expectedRoute: 'HrmsSelfService',
    },
    {
      url: 'atmp://hrms/employees/emp_99',
      expectedKind: 'hrms_employee',
      requiredAny: ['hrms.directory'],
      expectedRoute: 'HrmsEmployeeProfile',
    },
    {
      url: 'atmp://search',
      expectedKind: 'search',
      requiredAny: ['search.read'],
      expectedRoute: 'Search',
    },
    {
      url: 'atmp://dashboard',
      expectedKind: 'dashboard',
      requiredAny: ['dashboard.read'],
      expectedRoute: 'Dashboard',
    },
    {
      url: 'atmp://approvals/apr_1',
      expectedKind: 'approval',
      requiredAny: ['approvals.read'],
      expectedRoute: 'ApprovalDetail',
    },
    {
      url: 'atmp://tasks/tsk_1',
      expectedKind: 'task',
      requiredAny: ['tasks.read'],
      expectedRoute: 'TaskDetail',
    },
    {
      url: 'atmp://projects/prj_1',
      expectedKind: 'project',
      requiredAny: ['projects.read'],
      expectedRoute: 'ProjectDetail',
    },
    {
      url: 'atmp://directory/people/usr_4',
      expectedKind: 'directory_person',
      requiredAny: ['directory.people'],
      expectedRoute: 'PersonDetail',
    },
  ];

  it.each(cases)(
    'maps $url -> $expectedKind requiring $requiredAny',
    ({url, expectedKind, requiredAny, expectedRoute}) => {
      const target = parseDeepLink(url);
      expect(target).not.toBeNull();
      expect(target?.kind).toBe(expectedKind);
      if (target == null) {return;}

      const caps = requiredCapabilitiesForTarget(target);
      expect(caps).toEqual(requiredAny);

      const mapped = routeForTarget(target, 'ws_1');
      expect(mapped.screen).toBe(expectedRoute);
    },
  );

  it('rejects deep links carrying a foreign or mismatched workspaceId', () => {
    const foreign = parseDeepLink('atmp://tasks/tsk_77?workspaceId=ws_other');
    expect(foreign).not.toBeNull();
    if (foreign != null) {
      expect(isDeepLinkInScope(foreign, 'ws_1')).toBe(false);
      expect(isDeepLinkInScope(foreign, 'ws_other')).toBe(true);
    }
    expect(parseDeepLink('atmp://workspaces/ws_1/tasks/tsk_77?workspaceId=ws_other')).toBeNull();
  });
});

describe('Navigation recovery when modules, permissions or workspace change mid-session', () => {
  it('flags active routes for recovery on module disable, permission revocation, or wrong workspace', () => {
    const answers: OrganizationAnswers = new Map([
      [organizationAnswerKey('acc_1', 'org_1', 'directory.teams'), 'allowed'],
      [organizationAnswerKey('acc_1', 'org_1', 'directory.people'), 'denied'],
    ]);
    const fullScope = makeScope({
      grants: new Set([
        'workspace.read',
        'hrms.view',
        'hrms.employees.read',
        'attendance.view',
        'attendance.approve',
      ]),
    });

    // Field route allowed when attendance.approve present
    expect(
      isRouteAuthorized(
        {name: 'TeamAttendance', params: {initialTab: 'FIELD', workspaceId: 'ws_1'}},
        fullScope,
        answers,
      ),
    ).toBe(true);

    // Cross-workspace route param immediately fails authorization
    expect(
      isRouteAuthorized(
        {name: 'TaskDetail', params: {taskId: 't1', workspaceId: 'ws_old'}},
        fullScope,
        answers,
      ),
    ).toBe(false);

    // Directory Teams only must NOT authorize People segment
    expect(
      isRouteAuthorized(
        {name: 'DirectoryHome', params: {segment: 'people'}},
        fullScope,
        answers,
      ),
    ).toBe(false);
    expect(
      isRouteAuthorized(
        {name: 'DirectoryHome', params: {segment: 'teams'}},
        fullScope,
        answers,
      ),
    ).toBe(true);

    // Mid-session HRMS disable forces recovery off HrmsManagerHub
    const hrmsDisabledScope = makeScope({
      grants: new Set(['workspace.read', 'hrms.view', 'hrms.employees.read']),
      enabledModules: ['tasks'],
      memberModuleAccess: {tasks: true, hrms: false},
      navigationHrmsAvailable: false,
    });
    const navState = {
      index: 1,
      routes: [
        {name: 'MoreHub'},
        {name: 'HrmsManagerHub', params: {workspaceId: 'ws_1'}},
      ],
    };
    expect(extractActiveRouteChain(navState).map(r => r.name)).toEqual(['HrmsManagerHub']);
    expect(needsNavigationRecovery(navState, hrmsDisabledScope, answers)).toBe(true);

    // Revoking attendance.approve forces recovery off TeamAttendance FIELD tab
    const revokedFieldScope = makeScope({
      grants: new Set(['workspace.read', 'attendance.view']),
    });
    expect(
      needsNavigationRecovery(
        {index: 0, routes: [{name: 'TeamAttendance', params: {initialTab: 'FIELD'}}]},
        revokedFieldScope,
        answers,
      ),
    ).toBe(true);
  });
});

describe('Workspace-isolated offline outbox sync & replay handlers', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    await outboxQueue.__resetForTests();
    jest.clearAllMocks();
  });

  it('halts flushScope mid-batch if scope epoch becomes stale', async () => {
    const scopeA = makeScope({
      epoch: 10,
      workspaceId: 'ws_A',
      grants: new Set(['workspace.read', 'task.read', 'comment.create']),
    });
    await outboxQueue.enqueueTaskComment(scopeA, {taskId: 't1', content: 'First'});
    await outboxQueue.enqueueTaskComment(scopeA, {taskId: 't2', content: 'Second'});

    let current = true;
    const executed: string[] = [];
    offlineSyncEngine.registerKind('task.comment', async (_scope, m) => {
      executed.push(m.kind === 'task.comment' ? m.payload.taskId : '');
      current = false;
      return {outcome: 'succeeded'};
    });
    offlineSyncEngine.configure({
      executor: async () => ({outcome: 'succeeded'}),
      revalidator: async () => true,
      canExecuteKind: () => true,
      isScopeCurrent: s => current && s.epoch === 10,
    });

    await offlineSyncEngine.flushScope(scopeA);

    expect(executed).toEqual(['t1']);
    const remaining = outboxQueue.getForScope(scopeA);
    expect(remaining.some(i => i.kind === 'task.comment' && i.payload.taskId === 't2')).toBe(true);
  });

  it('skips queued items belonging to a different workspace without hitting replay handlers', async () => {
    const scopeA = makeScope({epoch: 20, workspaceId: 'ws_A'});
    const scopeB = makeScope({epoch: 21, workspaceId: 'ws_B'});
    await outboxQueue.enqueueTaskComment(scopeB, {taskId: 't_b', content: 'Secret B'});

    const execSpy = jest.fn(async () => ({outcome: 'succeeded' as const}));
    offlineSyncEngine.registerKind('task.comment', execSpy);
    offlineSyncEngine.configure({
      executor: async () => ({outcome: 'succeeded'}),
      revalidator: async () => true,
      canExecuteKind: () => true,
      isScopeCurrent: s => s.epoch === 20 && s.workspaceId === 'ws_A',
    });

    await offlineSyncEngine.flushScope(scopeA);
    expect(execSpy).not.toHaveBeenCalled();
  });

  it('every offline replay service refuses cross-workspace/cross-account mutations with zero HTTP calls', async () => {
    const activeScope = makeScope({accountId: 'acc_1', workspaceId: 'ws_1', organizationId: 'org_1'});
    const foreignScope = makeScope({accountId: 'acc_other', workspaceId: 'ws_foreign', organizationId: 'org_other'});
    const syncAttSpy = jest.spyOn(attendanceApi, 'syncOfflineAttendance');
    const postCommentSpy = jest.spyOn(collabApi, 'postComment');
    const checklistsSpy = jest.spyOn(unit11Api, 'fetchChecklistsFull');
    const postProjectCommentSpy = jest.spyOn(projectsApi, 'postProjectComment');

    const attMut = await outboxQueue.enqueueAttendancePunch(foreignScope, {
      eventType: 'CHECK_IN',
      occurredAt: new Date().toISOString(),
      clientEventId: 'mob_att_12345',
    });
    const attRes = await replayAttendancePunch(activeScope, attMut);
    expect(attRes.outcome).toBe('retry_later');
    expect(syncAttSpy).not.toHaveBeenCalled();

    const commentMut = await outboxQueue.enqueueTaskComment(foreignScope, {taskId: 't1', content: 'hi'});
    const taskCommentRes = await replayTaskComment(activeScope, commentMut);
    expect(taskCommentRes.outcome).toBe('retry_later');
    expect(postCommentSpy).not.toHaveBeenCalled();

    const patchMut = await outboxQueue.enqueueTaskPatch(foreignScope, {
      taskId: 't1',
      patch: {title: 'Hack'},
      expectedVersion: 1,
    });
    const taskPatchRes = await replayTaskPatch(activeScope, patchMut);
    expect(taskPatchRes.outcome).toBe('retry_later');

    const clToggleMut = await outboxQueue.enqueueChecklistToggle(foreignScope, {
      taskId: 't1',
      checklistId: 'cl1',
      itemId: 'i1',
      isCompleted: true,
    });
    const clToggleRes = await replayChecklistToggle(activeScope, clToggleMut);
    expect(clToggleRes.outcome).toBe('retry_later');
    expect(checklistsSpy).not.toHaveBeenCalled();

    const clReorderMut = await outboxQueue.enqueueChecklistReorder(foreignScope, {
      taskId: 't1',
      checklistId: 'cl1',
      orderedItemIds: ['i1'],
    });
    const clReorderRes = await replayChecklistReorder(activeScope, clReorderMut);
    expect(clReorderRes.outcome).toBe('retry_later');

    const projCommentMut = await outboxQueue.enqueueProjectComment(foreignScope, {
      projectId: 'p1',
      content: 'hi',
    });
    const projCommentRes = await replayProjectComment(activeScope, projCommentMut);
    expect(projCommentRes.outcome).toBe('retry_later');
    expect(postProjectCommentSpy).not.toHaveBeenCalled();

    const projMsMut = await outboxQueue.enqueueMilestoneStatus(foreignScope, {
      projectId: 'p1',
      milestoneId: 'm1',
      status: 'COMPLETED',
      fromStatus: 'NOT_STARTED',
    });
    const projMsRes = await replayMilestoneStatus(activeScope, projMsMut);
    expect(projMsRes.outcome).toBe('retry_later');
  });
});

describe('Attendance verification fail-closed checks', () => {
  const basePolicy = {
    workMode: 'ON_SITE' as const,
    action: 'CHECK_IN' as const,
    online: true,
    allowedMethods: ['TRUSTED_DEVICE', 'NETWORK'],
    gpsMode: 'OFF',
    qrVerificationMode: 'OFF',
    selfieVerificationMode: 'OFF',
    allowOfflineCheckIn: false,
    locationConsentRequired: false,
    locationConsentGranted: false,
    gpsStatus: 'granted' as const,
    gpsCaptured: false,
    gpsAccuracyMeters: null,
    selfieStatus: 'granted' as const,
    selfieCaptured: false,
    qrToken: '',
  };

  it('requires explicit true for TRUSTED_DEVICE and NETWORK when required (never fails open on null/undefined)', () => {
    const unresolved = evaluateVerificationRequirements({
      ...basePolicy,
      deviceTrustMode: 'REQUIRED',
      networkVerificationMode: 'REQUIRED_ALL',
      deviceTrusted: undefined,
      networkAllowed: undefined,
    });
    expect(unresolved.canInitiatePunch).toBe(false);
    expect(unresolved.items.find(i => i.method === 'TRUSTED_DEVICE')?.statusLabel).toMatch(/pending/i);
    expect(unresolved.items.find(i => i.method === 'NETWORK')?.statusLabel).toMatch(/unverified/i);

    const rejected = evaluateVerificationRequirements({
      ...basePolicy,
      deviceTrustMode: 'REQUIRED',
      networkVerificationMode: 'REQUIRED_ALL',
      deviceTrusted: false,
      networkAllowed: false,
    });
    expect(rejected.canInitiatePunch).toBe(false);
    expect(rejected.items.find(i => i.method === 'TRUSTED_DEVICE')?.statusLabel).toMatch(/untrusted/i);
    expect(rejected.items.find(i => i.method === 'NETWORK')?.statusLabel).toMatch(/restricted/i);

    const verified = evaluateVerificationRequirements({
      ...basePolicy,
      deviceTrustMode: 'REQUIRED',
      networkVerificationMode: 'REQUIRED_ALL',
      deviceTrusted: true,
      networkAllowed: true,
    });
    expect(verified.canInitiatePunch).toBe(true);
  });

  it('blocks offline punch cleanly when policy forbids offline check-in', () => {
    const offlineBlocked = evaluateVerificationRequirements({
      ...basePolicy,
      online: false,
      deviceTrustMode: 'OFF',
      networkVerificationMode: 'OFF',
      allowOfflineCheckIn: false,
    });
    expect(offlineBlocked.canInitiatePunch).toBe(false);
    expect(offlineBlocked.blockingReasons.join(' ')).toMatch(/offline/i);
  });
});
