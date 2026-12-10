import {CAPABILITIES, evaluateCapability, organizationAnswerKey} from '../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../src/access/permissionKeys.generated';
import type {ConfirmedScope} from '../../src/features/workspaces/types';
import {isTabAvailable} from '../../src/navigation/registry';

const scope = (over: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'acct',
  workspaceId: 'ws',
  workspaceName: 'WS',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org',
  organizationName: 'Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set<string>(),
  confirmedAt: 0,
  ...over,
});

const none = new Map<string, 'allowed' | 'denied'>();
const directoryTab = {anyOf: ['directory.people', 'directory.departments', 'directory.teams'] as const};

describe('capabilities', () => {
  it('uses only real backend permission keys', () => {
    for (const cap of Object.values(CAPABILITIES)) {
      for (const key of cap.all) {
        expect(PERMISSION_KEYS).toContain(key);
      }
    }
    expect(PERMISSION_KEYS.length).toBeGreaterThanOrEqual(38);
  });

  it('is unresolved before a scope exists', () => {
    expect(evaluateCapability('directory.people', null, none)).toBe('unresolved');
  });

  it('requires every key the backend asserts (People needs both)', () => {
    expect(evaluateCapability('directory.people', scope({grants: new Set(['employees.view'])}), none)).toBe('denied');
    expect(
      evaluateCapability('directory.people', scope({grants: new Set(['employees.view', 'workspace.members.read'])}), none),
    ).toBe('allowed');
  });

  it('keeps two workspaces with different grants apart', () => {
    const a = scope({workspaceId: 'A', grants: new Set(['departments.view'])});
    const b = scope({workspaceId: 'B', grants: new Set(['invitation.read'])});
    expect(evaluateCapability('directory.departments', a, none)).toBe('allowed');
    expect(evaluateCapability('directory.departments', b, none)).toBe('denied');
    expect(evaluateCapability('invitations.sent', b, none)).toBe('allowed');
  });

  it('omits organization-only and invitation operations in Personal', () => {
    const p = scope({isPersonal: true, organizationId: null, grants: new Set(PERMISSION_KEYS)});
    expect(evaluateCapability('directory.teams', p, none)).toBe('denied');
    expect(evaluateCapability('invitations.create', p, none)).toBe('denied');
  });

  it('never derives organization grants; only the server answer settles them', () => {
    const s = scope({grants: new Set(['team.read'])}); // a workspace grant does not imply the org grant
    expect(evaluateCapability('directory.teams', s, none)).toBe('unresolved');
    const answers = new Map([[organizationAnswerKey('acct', 'org', 'directory.teams'), 'allowed' as const]]);
    expect(evaluateCapability('directory.teams', s, answers)).toBe('allowed');
    const otherAccount = new Map([[organizationAnswerKey('someone-else', 'org', 'directory.teams'), 'allowed' as const]]);
    expect(evaluateCapability('directory.teams', s, otherAccount)).toBe('unresolved');
  });

  it('a restricted guest or client with only shared-item access gets no Directory tab', () => {
    const guest = scope({memberType: 'GUEST', grants: new Set(['task.read', 'project.read'])});
    const state = (id: keyof typeof CAPABILITIES) => evaluateCapability(id, guest, none);
    expect(isTabAvailable(directoryTab, state)).toBe(false);
  });

  it('shows Directory when any destination is allowed', () => {
    const s = scope({grants: new Set(['departments.view'])});
    expect(isTabAvailable(directoryTab, id => evaluateCapability(id, s, none))).toBe(true);
  });

  it('enforces module visibility, memberModuleAccess, navigation meta and guest exclusions across 4 layers (UIX-014)', () => {
    // 1. Disabled module (including empty enabledModules: []) hides Approvals tab & HRMS & Attendance even with grants
    const disabledApprovals = scope({
      enabledModules: ['tasks'],
      grants: new Set(['task.read', 'approval.read', 'hrms.view', 'attendance.view']),
    });
    expect(evaluateCapability('approvals.read', disabledApprovals, none)).toBe('denied');
    expect(evaluateCapability('hrms.view', disabledApprovals, none)).toBe('denied');
    expect(evaluateCapability('attendance.view', disabledApprovals, none)).toBe('denied');
    expect(evaluateCapability('tasks.read', disabledApprovals, none)).toBe('allowed');

    const emptyModules = scope({
      enabledModules: [],
      grants: new Set(['task.read', 'approval.read']),
    });
    expect(evaluateCapability('tasks.read', emptyModules, none)).toBe('denied');

    // 2. memberModuleAccess: { hrms: false } revokes HRMS for non-owner, NOT for workspace owner
    const memberRevoked = scope({
      isOwner: false,
      enabledModules: ['tasks', 'attendance', 'hrms'],
      memberModuleAccess: {hrms: false, attendance: true},
      grants: new Set(['task.read', 'attendance.view', 'hrms.view', 'hrms.shifts.view']),
    });
    expect(evaluateCapability('hrms.view', memberRevoked, none)).toBe('denied');
    expect(evaluateCapability('hrms.shifts', memberRevoked, none)).toBe('denied');
    expect(evaluateCapability('attendance.view', memberRevoked, none)).toBe('allowed');

    const ownerBypass = scope({
      isOwner: true,
      enabledModules: ['tasks', 'hrms'],
      memberModuleAccess: {hrms: false},
      grants: new Set(['hrms.view']),
    });
    expect(evaluateCapability('hrms.view', ownerBypass, none)).toBe('allowed');

    // 3. Server navigation meta denial overrides stale optimistic grants
    const navDenied = scope({
      enabledModules: ['tasks', 'attendance', 'hrms'],
      navigationAttendanceAvailable: false,
      navigationHrmsAvailable: false,
      grants: new Set(['attendance.view', 'hrms.view']),
    });
    expect(evaluateCapability('attendance.view', navDenied, none)).toBe('denied');
    expect(evaluateCapability('hrms.view', navDenied, none)).toBe('denied');

    // 4. GUEST is strictly blocked from Approvals, Ideas, Attendance, HRMS, Reports, and People Directory
    const guestWithOvergrants = scope({
      memberType: 'GUEST',
      enabledModules: ['tasks', 'approvals', 'ideas', 'attendance', 'leave', 'hrms', 'reports', 'employees'],
      grants: new Set(PERMISSION_KEYS),
    });
    expect(evaluateCapability('approvals.read', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('ideas.read', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('attendance.view', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('hrms.view', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('reports.access', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('directory.people', guestWithOvergrants, none)).toBe('denied');
    expect(evaluateCapability('tasks.read', guestWithOvergrants, none)).toBe('allowed');
  });
});
