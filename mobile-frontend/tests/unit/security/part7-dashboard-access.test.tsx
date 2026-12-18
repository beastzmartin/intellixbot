import {render} from '@testing-library/react-native';
import React from 'react';

import {evaluateCapability, type OrganizationAnswers} from '../../../src/access/capabilities';
import {
  LineChartWidgetDataSchema,
  RecentActivityWidgetDataSchema,
  SUPPORTED_WIDGET_TYPES,
  TaskListWidgetDataSchema,
  WorkloadSummaryWidgetDataSchema,
} from '../../../src/features/dashboards/api';
import {DashboardWidget} from '../../../src/features/dashboards/components/DashboardWidget';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

jest.mock('react-native-svg', () => {
  const {View} = jest.requireActual('react-native');
  const SvgMock = ({children}: {children?: React.ReactNode}): React.JSX.Element => <View>{children}</View>;
  return {
    __esModule: true,
    default: SvgMock,
    Circle: View,
    Line: View,
    Path: View,
  };
});

const NO_ORG: OrganizationAnswers = new Map();

const scope = (over: Partial<ConfirmedScope> = {}): ConfirmedScope => ({
  epoch: 1,
  accountId: 'acc-1',
  workspaceId: 'ws-1',
  workspaceName: 'Ops Workspace',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: false,
  organizationId: 'org-1',
  organizationName: 'Acme Org',
  memberType: 'EMPLOYEE',
  roleName: 'Member',
  grants: new Set([
    'workspace.read',
    'task.read',
    'project.read',
    'workload.read',
    'dashboard.view',
    'dashboard.manage',
    'attendance.view',
    'hrms.view',
  ]),
  enabledModules: ['tasks', 'projects', 'workload', 'attendance', 'hrms'],
  memberModuleAccess: null,
  navigationAttendanceAvailable: true,
  navigationHrmsAvailable: true,
  activeModule: 'tasks',
  confirmedAt: 0,
  ...over,
});

describe('Part 7 Mobile Custom Dashboard Widgets & External Isolation', () => {
  it('supports all 8 canonical custom widget types and validates their payloads', () => {
    expect([...SUPPORTED_WIDGET_TYPES]).toEqual([
      'KPI_CARD',
      'TASK_LIST',
      'BAR_CHART',
      'LINE_CHART',
      'DONUT_CHART',
      'WORKLOAD_SUMMARY',
      'APPROVAL_QUEUE',
      'RECENT_ACTIVITY',
    ]);

    expect(
      TaskListWidgetDataSchema.safeParse([
        {id: 't1', taskKey: 'OPS-1', title: 'Ship release', priority: 'HIGH', status: {name: 'Active'}, project: {name: 'Core'}},
      ]).success,
    ).toBe(true);
    expect(
      LineChartWidgetDataSchema.safeParse({
        series: [
          {date: '2026-12-16', created: 2, completed: 1},
          {date: '2026-12-17', created: 3, completed: 3},
        ],
        totalCreated: 5,
        totalCompleted: 4,
      }).success,
    ).toBe(true);
    expect(
      WorkloadSummaryWidgetDataSchema.safeParse({
        available: true,
        members: [{userId: 'u1', displayName: 'Asha', activeTasks: 4, overdueTasks: 1, estimatedHours: 6.5}],
      }).success,
    ).toBe(true);
    expect(
      RecentActivityWidgetDataSchema.safeParse({
        available: true,
        items: [{id: 'a1', activityType: 'STATUS_CHANGED', actor: {displayName: 'Dev'}, task: {title: 'Audit billing', taskKey: 'OPS-2'}}],
      }).success,
    ).toBe(true);
  });

  it('renders TASK_LIST, LINE_CHART, WORKLOAD_SUMMARY and RECENT_ACTIVITY and handles permission-restricted widgets', () => {
    const taskUi = render(
      <DashboardWidget
        type="TASK_LIST"
        title="Open Focus"
        data={[{id: 't1', taskKey: 'OPS-9', title: 'Fix billing widget', priority: 'HIGH', status: {name: 'In Progress'}, project: {name: 'Platform'}}]}
      />,
    );
    expect(taskUi.getByText('Open Focus')).toBeTruthy();
    expect(taskUi.getByText('Fix billing widget')).toBeTruthy();

    const lineUi = render(
      <DashboardWidget
        type="LINE_CHART"
        title="Velocity"
        data={{
          series: [
            {date: '2026-12-16', created: 3, completed: 2},
            {date: '2026-12-17', created: 4, completed: 3},
          ],
          totalCreated: 7,
          totalCompleted: 5,
        }}
      />,
    );
    expect(lineUi.getByText('Velocity')).toBeTruthy();
    expect(lineUi.getByText('Created 7 · Completed 5')).toBeTruthy();

    const workloadDeniedUi = render(
      <DashboardWidget
        type="WORKLOAD_SUMMARY"
        title="Team Load"
        data={{available: false, reason: 'PERMISSION_DENIED', members: []}}
      />,
    );
    expect(workloadDeniedUi.getByText('Team Load: permission required to view this widget.')).toBeTruthy();

    const activityUi = render(
      <DashboardWidget
        type="RECENT_ACTIVITY"
        title="Latest Feed"
        data={{
          available: true,
          items: [{id: 'act1', activityType: 'TASK_CREATED', actor: {displayName: 'Maya'}, task: {title: 'Verify webhooks', taskKey: 'SEC-4'}}],
        }}
      />,
    );
    expect(activityUi.getByText('Verify webhooks')).toBeTruthy();
    expect(activityUi.getByText('Maya · task created')).toBeTruthy();
  });

  it('denies custom dashboards and internal capabilities across CLIENT, CLIENT_EXTERNAL, EXTERNAL_CLIENT, GUEST and PROJECT_COLLABORATOR', () => {
    for (const restrictedType of ['CLIENT', 'CLIENT_EXTERNAL', 'EXTERNAL_CLIENT', 'GUEST', 'PROJECT_COLLABORATOR']) {
      const restrictedScope = scope({memberType: restrictedType, roleName: restrictedType});
      expect(evaluateCapability('dashboard.custom', restrictedScope, NO_ORG)).toBe('denied');
      expect(evaluateCapability('dashboard.manage', restrictedScope, NO_ORG)).toBe('denied');
      expect(evaluateCapability('analytics.personal', restrictedScope, NO_ORG)).toBe('denied');
      expect(evaluateCapability('workload.read', restrictedScope, NO_ORG)).toBe('denied');
      expect(evaluateCapability('attendance.view', restrictedScope, NO_ORG)).toBe('denied');
      expect(evaluateCapability('hrms.view', restrictedScope, NO_ORG)).toBe('denied');
    }
  });
});
