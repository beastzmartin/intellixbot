/// <reference types="node" />
import * as fs from 'fs';
import * as path from 'path';

import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';
import {setLocationAdapter, type LocationAdapter} from '../../../src/infrastructure/location/locationAdapter';
import {
  assessGpsFixQuality,
  captureVerifiedGpsWithGuidance,
  evaluatePermissionSnapshot,
} from '../../../src/infrastructure/permissions/attendancePermissions';

const spec = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8'),
) as {paths: Record<string, Record<string, unknown>>};

const ATTENDANCE_V3_PART13_BINDINGS: ReadonlyArray<[string, string]> = [
  ['get', apiPaths.workspaceAttendance('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceCheckIn('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceCheckOut('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceBreakStart('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceBreakEnd('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceOfflineSync('{workspaceId}')],
  ['get', apiPaths.workspaceAttendancePolicyAllowances('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCommandCenterOverview('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCommandCenterFilters('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCommandCenterRecords('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCalendarEmployee('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCalendarDayDetail('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceCalendarMatrix('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceUnifiedApprovals('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceUnifiedApprovalDecide('{workspaceId}', '{requestId}')],
  ['post', apiPaths.workspaceAttendanceUnifiedApprovalResubmit('{workspaceId}', '{requestId}')],
  ['post', apiPaths.workspaceAttendanceUnifiedApprovalWithdraw('{workspaceId}', '{requestId}')],
  ['post', apiPaths.workspaceAttendanceUnifiedApprovalComments('{workspaceId}', '{requestId}')],
  ['post', apiPaths.workspaceAttendanceSubmitDispute('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceSupervisorRoster('{workspaceId}')],
  ['post', apiPaths.workspaceAttendanceSupervisorMark('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceFieldOverview('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceFieldLocations('{workspaceId}')],
  ['get', apiPaths.workspaceAttendanceFieldTimeline('{workspaceId}', '{employeeId}')],
  ['post', apiPaths.workspaceAttendanceFieldVisitSupervisorVerify('{workspaceId}', '{visitId}')],
  ['get', apiPaths.workspaceHrmsHolidays('{workspaceId}')],
];

describe('Part 13 Attendance OpenAPI contract bindings & device permission recovery', () => {
  afterEach(() => {
    setLocationAdapter(null);
  });

  it.each(ATTENDANCE_V3_PART13_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('produces contextual guidance for denied, disabled, approximate, and mocked GPS fixes', async () => {
    const mockAdapter: LocationAdapter = {
      isAvailable: () => true,
      source: () => 'MOBILE',
      captureOnce: async () => ({kind: 'denied', source: 'MOBILE'}),
      openSettings: async () => true,
    };
    setLocationAdapter(mockAdapter);

    const denied = await captureVerifiedGpsWithGuidance(5_000, 100);
    expect(denied.permissionState).toBe('denied');
    expect(denied.guidance?.canOpenSettings).toBe(true);

    const approx = assessGpsFixQuality(
      {
        kind: 'reading',
        latitude: 19.07,
        longitude: 72.87,
        accuracyMeters: 250,
        capturedAt: '2026-12-08T10:00:00.000Z',
        isMocked: false,
      },
      100,
    );
    expect(approx.permissionState).toBe('approximate');
    expect(approx.accuracyWarning).toContain('250m');

    const mocked = assessGpsFixQuality(
      {
        kind: 'reading',
        latitude: 19.07,
        longitude: 72.87,
        accuracyMeters: 15,
        capturedAt: '2026-12-08T10:00:00.000Z',
        isMocked: true,
      },
      100,
    );
    expect(mocked.accuracyWarning).toContain('Mock');

    const snap = evaluatePermissionSnapshot(100);
    expect(snap.camera.state).toBe('unavailable');
    expect(snap.attachments.state).toBe('unavailable');
  });
});
