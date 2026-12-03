/// <reference types="node" />
/**
 * Contract verification for Part 9: every bound path + verb exists in
 * ../contracts/api/openapi.json and every capability uses real RBAC keys.
 */
import * as fs from 'fs';
import * as path from 'path';

import {CAPABILITIES} from '../../../src/access/capabilities';
import {PERMISSION_KEYS} from '../../../src/access/permissionKeys.generated';
import {assertRelativeApiPath} from '../../../src/api/client';
import {API_PREFIX, apiPaths} from '../../../src/config/api';

const spec = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../../contracts/api/openapi.json'), 'utf8'),
) as {paths: Record<string, Record<string, unknown>>};

const W = '{workspaceId}';
const R = '{id}';

export const PART9_BINDINGS: ReadonlyArray<[string, string]> = [
  // Dashboard & analytics
  ['get', apiPaths.meTasks()],
  ['get', apiPaths.meAnalytics()],
  ['get', apiPaths.projectAnalytics('{projectId}')],
  ['get', apiPaths.departmentAnalytics('{departmentId}')],
  ['get', apiPaths.organizationAnalytics('{organizationId}')],
  ['get', apiPaths.workspaceDashboardSummary(W)],
  ['get', apiPaths.workspaceDashboardFilterOptions(W)],
  ['get', apiPaths.workspaceDashboards(W)],
  ['post', apiPaths.dashboardQuery('{dashboardId}')],
  // Workload
  ['get', apiPaths.workspaceWorkload(W)],
  // Attendance & leave
  ['get', apiPaths.workspaceAttendance(W)],
  ['post', apiPaths.workspaceAttendanceCheckIn(W)],
  ['post', apiPaths.workspaceAttendanceCheckOut(W)],
  ['get', apiPaths.workspaceLeaveRequests(W)],
  ['post', apiPaths.workspaceLeaveRequests(W)],
  ['post', apiPaths.workspaceLeaveApprove(W, '{leaveId}')],
  ['post', apiPaths.workspaceLeaveReject(W, '{leaveId}')],
  ['post', apiPaths.workspaceLeaveCancel(W, '{leaveId}')],
  // Report Center
  ['get', apiPaths.reportBuilderTypes(W)],
  ['get', apiPaths.reportBuilderColumns(W)],
  ['get', apiPaths.reportBuilderSettings(W)],
  ['get', apiPaths.generatedReports(W)],
  ['post', apiPaths.generatedReports(W)],
  ['get', apiPaths.generatedReport(W, R)],
  ['get', apiPaths.generatedReportStatus(W, R)],
  ['get', apiPaths.generatedReportData(W, R)],
  ['post', apiPaths.generatedReportRetry(W, R)],
  ['post', apiPaths.generatedReportDownloadLink(W, R)],
  ['get', apiPaths.generatedReportDownload(W, R)],
  ['get', apiPaths.reportAiContext(W)],
  ['get', apiPaths.reportAiInsights(W, '{reportId}')],
  ['post', apiPaths.reportAiInsights(W, '{reportId}')],
];

describe('Part 9 contract bindings', () => {
  it.each(PART9_BINDINGS)('%s %s exists in openapi.json', (verb, relative) => {
    assertRelativeApiPath(relative);
    const full = `${API_PREFIX}${decodeURIComponent(relative)}`;
    expect(spec.paths[full]).toBeDefined();
    expect(spec.paths[full]?.[verb]).toBeDefined();
  });

  it('uses only real backend RBAC keys in Part 9 capabilities', () => {
    const ids = [
      'dashboard.read',
      'analytics.read',
      'analytics.departments',
      'workload.read',
      'attendance.view',
      'attendance.checkIn',
      'attendance.team',
      'leave.view',
      'leave.create',
      'leave.approve',
      'leave.reject',
      'reports.access',
      'reports.create',
    ] as const;
    for (const id of ids) {
      const cap = CAPABILITIES[id];
      expect(cap).toBeDefined();
      for (const perm of cap.all) {
        expect(PERMISSION_KEYS).toContain(perm);
      }
      if ('any' in cap && cap.any != null) {
        for (const perm of cap.any) {
          expect(PERMISSION_KEYS).toContain(perm);
        }
      }
    }
  });

  it('keeps HR capabilities out of Personal workspaces', () => {
    for (const id of ['workload.read', 'attendance.view', 'attendance.checkIn', 'leave.view', 'leave.create'] as const) {
      expect((CAPABILITIES[id] as {notInPersonal?: boolean}).notInPersonal).toBe(true);
    }
  });
});
