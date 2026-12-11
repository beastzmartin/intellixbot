import {CAPABILITIES, evaluateCapability, type CapabilityId} from '../../src/access/capabilities';
import type {ConfirmedScope} from '../../src/features/workspaces/types';

/**
 * DEC-337 (mirrors backend navigation-registry.constant.ts): a plain member never sees HRMS. Every HRMS-group
 * capability needs hrms.view; attendance/leave keys no longer open HRMS, while the member's own Attendance and
 * Leave capabilities stay allowed.
 */
const MEMBER_GRANTS = [
  'workspace.read',
  'task.read',
  'task.create',
  'project.read',
  'attendance.view',
  'attendance.create',
  'leave.view',
  'leave.create',
  'approval.read',
  'approval.decide',
];

const scope = (overrides: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'user-1',
  workspaceId: 'ws-1',
  workspaceName: 'Acme',
  workspaceType: 'BUSINESS',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Acme Org',
  memberType: 'EMPLOYEE',
  roleName: 'Employee / Member',
  grants: new Set(MEMBER_GRANTS),
  enabledModules: ['tasks', 'projects', 'attendance', 'leave', 'hrms', 'approvals'],
  memberModuleAccess: null,
  navigationAttendanceAvailable: true,
  navigationHrmsAvailable: null,
  confirmedAt: Date.now(),
  ...overrides,
});

const hrmsCapabilityIds = (Object.keys(CAPABILITIES) as CapabilityId[]).filter(
  id => (CAPABILITIES[id] as {navGroup?: string}).navGroup === 'hrms',
);
const noOrg = new Map();

describe('DEC-337 members never see HRMS (mobile)', () => {
  it('covers the whole HRMS capability group', () => {
    expect(hrmsCapabilityIds.length).toBeGreaterThanOrEqual(30);
  });

  it('denies every HRMS capability for a plain member, even if the server flag is missing', () => {
    for (const id of hrmsCapabilityIds) {
      expect([id, evaluateCapability(id, scope(), noOrg)]).toEqual([id, 'denied']);
    }
  });

  it('denies HRMS even when the member holds an hrms page key but not hrms.view', () => {
    const s = scope({grants: new Set([...MEMBER_GRANTS, 'hrms.leave.view', 'hrms.payslips.self', 'hrms.shifts.view'])});
    expect(evaluateCapability('hrms.leave', s, noOrg)).toBe('denied');
    expect(evaluateCapability('hrms.payslipsSelf', s, noOrg)).toBe('denied');
    expect(evaluateCapability('hrms.shifts', s, noOrg)).toBe('denied');
  });

  it('keeps the member own Attendance and Leave', () => {
    const s = scope();
    expect(evaluateCapability('leave.view', s, noOrg)).toBe('allowed');
    expect(evaluateCapability('attendance.view', s, noOrg)).toBe('allowed');
  });

  it('allows HRMS for hrms.view holders and the owner', () => {
    const hr = scope({grants: new Set([...MEMBER_GRANTS, 'hrms.view', 'hrms.leave.view', 'hrms.shifts.view']), navigationHrmsAvailable: true});
    expect(evaluateCapability('hrms.view', hr, noOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.leave', hr, noOrg)).toBe('allowed');
    expect(evaluateCapability('hrms.shifts', hr, noOrg)).toBe('allowed');

    const owner = scope({isOwner: true, grants: new Set(['hrms.view']), navigationHrmsAvailable: true});
    expect(evaluateCapability('hrms.view', owner, noOrg)).toBe('allowed');
  });

  it('old attendance/leave fallbacks no longer open HRMS capabilities', () => {
    const s = scope({grants: new Set([...MEMBER_GRANTS, 'hrms.view']), navigationHrmsAvailable: true});
    // hrms.view alone (e.g. HR executive without the page key) does not turn attendance keys into HRMS access.
    expect(evaluateCapability('hrms.shifts', s, noOrg)).toBe('denied');
    expect(evaluateCapability('hrms.leaveApply', s, noOrg)).toBe('denied');
    expect(evaluateCapability('hrms.workforceRequest', s, noOrg)).toBe('denied');
    expect(evaluateCapability('hrms.leave', s, noOrg)).toBe('denied');
  });
});
