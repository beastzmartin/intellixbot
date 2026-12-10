import {notificationTarget} from '../../../src/features/notifications/logic';
import {isDeepLinkInScope, parseDeepLink} from '../../../src/infrastructure/deep-linking/deepLinkParser';

describe('Attendance, Leave, Field & HRMS deep links and FCM notifications', () => {
  it('routes Attendance, Correction, Verification, Request, Field, Leave & HRMS push notifications cleanly', () => {
    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'ATTENDANCE_RECORD',
        resourceId: 'rec-1',
      }),
    ).toEqual({kind: 'attendance_home', workspaceId: 'ws-1', tab: 'history', recordId: 'rec-1'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'ATTENDANCE_CORRECTION',
        resourceId: 'req-1',
      }),
    ).toEqual({kind: 'attendance_home', workspaceId: 'ws-1', tab: 'requests', recordId: 'req-1'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'VERIFICATION_REVIEW',
        resourceId: 'rev-1',
      }),
    ).toEqual({kind: 'attendance_home', workspaceId: 'ws-1', tab: 'approvals', recordId: 'rev-1'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'HRMS_WORKFORCE_REQUEST',
        resourceId: 'wf-1',
      }),
    ).toEqual({kind: 'attendance_home', workspaceId: 'ws-1', tab: 'requests', requestId: 'wf-1'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'FIELD_CLIENT_VISIT',
        resourceId: 'visit-1',
      }),
    ).toEqual({kind: 'attendance_home', workspaceId: 'ws-1', tab: 'field'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'LEAVE_REQUEST',
        resourceId: 'lv-1',
      }),
    ).toEqual({kind: 'leave_home', workspaceId: 'ws-1'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'HRMS_SHIFT_ROSTER_ENTRY',
        resourceId: 'ros-1',
      }),
    ).toEqual({kind: 'hrms_home', workspaceId: 'ws-1', tab: 'shifts'});

    expect(
      notificationTarget({
        workspaceId: 'ws-1',
        resourceType: 'HRMS_PAYSLIP',
        resourceId: 'pay-1',
      }),
    ).toEqual({kind: 'hrms_home', workspaceId: 'ws-1', tab: 'payslips'});
  });

  it('routes the newer HR notices (HRMS leave, expenses, loans, rosters) and overdue milestones', () => {
    const at = (resourceType: string): ReturnType<typeof notificationTarget> => notificationTarget({resourceType, resourceId: 'r-1', workspaceId: 'ws-1'});
    expect(at('HRMS_LEAVE')).toEqual({kind: 'leave_home', workspaceId: 'ws-1'});
    expect(at('HRMS_EXPENSE')).toEqual({kind: 'hrms_home', workspaceId: 'ws-1', tab: 'self_service'});
    expect(at('HRMS_LOAN')).toEqual({kind: 'hrms_home', workspaceId: 'ws-1', tab: 'self_service'});
    expect(at('HRMS_ROSTER')).toEqual({kind: 'hrms_home', workspaceId: 'ws-1', tab: 'shifts'});
    expect(at('MILESTONE')).toEqual({kind: 'projects_home', workspaceId: 'ws-1'});
  });

  it('parses atmp:// and https:// Attendance & HRMS URLs and enforces workspace isolation', () => {
    expect(parseDeepLink('atmp://attendance/calendar')).toEqual({
      kind: 'attendance_home',
      tab: 'calendar',
    });
    expect(parseDeepLink('atmp://attendance/policy')).toEqual({
      kind: 'attendance_home',
      tab: 'policy',
    });
    expect(parseDeepLink('atmp://attendance/requests')).toEqual({
      kind: 'attendance_home',
      tab: 'requests',
    });
    expect(parseDeepLink('atmp://team-attendance?tab=crew')).toEqual({
      kind: 'attendance_home',
      tab: 'crew',
    });
    expect(parseDeepLink('https://app.atmp.io/workspaces/ws-7/attendance?tab=field')).toEqual({
      kind: 'attendance_home',
      workspaceId: 'ws-7',
      tab: 'field',
    });
    expect(parseDeepLink('atmp://hrms/shifts')).toEqual({
      kind: 'hrms_home',
      tab: 'shifts',
    });

    const foreign = parseDeepLink('https://app.atmp.io/workspaces/ws-other/attendance');
    expect(foreign).not.toBeNull();
    if (foreign != null) {
      expect(isDeepLinkInScope(foreign, 'ws-mine')).toBe(false);
      expect(isDeepLinkInScope(foreign, 'ws-other')).toBe(true);
    }
  });
});
