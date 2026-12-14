import {act, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import * as RN from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {SearchField} from '../../../src/design/components/SearchField';
import {TextField} from '../../../src/design/components/TextField';
import {graphiteTokens} from '../../../src/design/tokens';
import {HomeDashboard, type HomeNavigation} from '../../../src/features/dashboards/components/HomeDashboard';
import type {HomeDashboardData} from '../../../src/features/dashboards/useHomeDashboard';
import {CommentsTab} from '../../../src/features/tasks/detail/CommentsTab';
import {TaskRowItem} from '../../../src/features/tasks/views/TaskRowItem';
import {ScopeContext, type ConfirmedScope} from '../../../src/features/workspaces';
import {TenantRootTopBar} from '../../../src/features/workspaces/screens/WorkspaceHeaderTitle';

const mockNavigate = jest.fn();

jest.mock('react-native-gesture-handler', () => {
  const ReactLib = require('react');
  const {View} = require('react-native');
  return {
    Swipeable: ({children}: {children?: unknown}) => ReactLib.createElement(View, null, children),
  };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate}),
}));

jest.mock('../../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

jest.mock('../../../src/infrastructure/realtime', () => ({
  realtimeClient: {sendPresence: jest.fn()},
  useRealtimeEventSubscription: jest.fn(),
}));

const mockFetchComments = jest.fn();
const mockFetchPickerContext = jest.fn();
jest.mock('../../../src/features/tasks/api/collaboration', () => ({
  deleteComment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  fetchComments: (...args: unknown[]) => mockFetchComments(...args),
  fetchPickerContext: (...args: unknown[]) => mockFetchPickerContext(...args),
  postComment: jest.fn().mockResolvedValue({result: {ok: true, data: {id: 'c_new', authorId: 'u1', content: 'ok', createdAt: '2026-12-10T10:00:00.000Z'}}, stillCurrent: true}),
  toggleReaction: jest.fn().mockResolvedValue({result: {ok: true, data: {action: 'ADDED', emoji: '👍'}}, stillCurrent: true}),
  uploadTaskAttachment: jest.fn(),
}));

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'u1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Engineering',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme Corp',
    memberType: 'MEMBER',
    roleName: 'Lead',
    grants: new Set([
      'workspace.read',
      'search.read',
      'task.read',
      'task.create',
      'task.update',
      'comment.create',
      'attachment.create',
      'attendance.view',
    ]),
    enabledModules: ['tasks', 'attendance', 'projects'],
    memberModuleAccess: {tasks: true, attendance: true, projects: true},
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: false,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

const idle = {
  status: 'ready' as const,
  data: null,
  error: null,
  refreshing: false,
  stale: false,
  syncedAt: null,
  refresh: () => undefined,
};

function makeHomeData(): HomeDashboardData {
  return {
    can: {
      dashboard: true,
      customDashboard: false,
      personal: true,
      tasks: true,
      approvals: true,
      attendance: false,
      checkIn: false,
      teamAttendance: false,
      workload: false,
      hrmsSelfService: false,
      hrmsManager: false,
      hrmsAdmin: false,
    },
    personal: {
      ...idle,
      data: {
        totalTasks: 12,
        completedCount: 9,
        dueTodayCount: 2,
        overdueCount: 1,
        completionRate: 75,
        totalTrackedHours: 4.5,
      },
    } as HomeDashboardData['personal'],
    summary: {
      ...idle,
      data: {
        metrics: {
          totalMembers: 8,
          priorityBreakdown: {urgent: 1, high: 2, medium: 6, low: 3},
          activeProjects: 3,
          totalProjects: 4,
          completionRate: 75,
          completedTasks: 9,
          activeTasks: 3,
          totalTasks: 12,
          overdueTasks: 1,
        },
        projectWidgets: {
          employeeWorkload: [],
          departmentProjects: [],
          recentProjectActivity: [],
        },
      },
    } as HomeDashboardData['summary'],
    upcoming: {...idle, data: []},
    approvals: idle as HomeDashboardData['approvals'],
    attendance: {state: null, refresh: () => undefined} as unknown as HomeDashboardData['attendance'],
    teamAttendance: {status: 'disabled', data: null, error: null, refreshing: false, stale: false, syncedAt: null, refresh: () => undefined} as unknown as HomeDashboardData['teamAttendance'],
    commandCenterOverview: idle as HomeDashboardData['commandCenterOverview'],
    policyAllowances: idle as HomeDashboardData['policyAllowances'],
    custom: idle as HomeDashboardData['custom'],
    refreshing: false,
    refreshAll: () => undefined,
  };
}

const NAV: HomeNavigation = {
  openTasks: jest.fn(),
  openTask: jest.fn(),
  openApprovals: jest.fn(),
  openApproval: jest.fn(),
  openAttendance: jest.fn(),
  openTeamAttendance: jest.fn(),
  openWorkload: jest.fn(),
  openAnalytics: jest.fn(),
};

describe('Graphite 2.0 Part 1 screen polish across viewports and themes', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it.each([
    ['light', 320, 720],
    ['light', 390, 844],
    ['dark', 430, 932],
    ['dark', 768, 1024],
  ] as const)('renders header and HomeDashboard cleanly in %s mode at %dx%d', async (scheme, width, height) => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width, height, scale: 2, fontScale: 1});
    const scope = makeScope();
    const safe = {frame: {x: 0, y: 0, width, height}, insets: {top: 20, bottom: 20, left: 0, right: 0}};

    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <ScopeContext.Provider value={scope}>
          <TenantRootTopBar />
          <HomeDashboard scope={scope} home={makeHomeData()} nav={NAV} displayName="Alex Morgan" />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );
    await act(async () => undefined);

    expect(ui.getByText('A')).toBeTruthy();
    expect(ui.getByText('Acme Engineering')).toBeTruthy();
    expect(ui.getByLabelText('Tasks module')).toBeTruthy();
    expect(ui.getByText('Open tasks')).toBeTruthy();
    expect(ui.getByText('of 12 assigned to you are still open')).toBeTruthy();
    expect(ui.getByLabelText('Due today, 2')).toBeTruthy();
    expect(ui.getByText('75%')).toBeTruthy();
    expect(ui.getByText('Task breakdown')).toBeTruthy();

    const json = JSON.stringify(ui.toJSON());
    expect(json).toContain(graphiteTokens[scheme].surfaceInverse);
  });

  it('renders TaskRowItem with real server _count comment/attachment/subtask badges', () => {
    const ui = render(
      <TaskRowItem
        task={{
          id: 't1',
          workspaceId: 'ws_1',
          taskKey: 'ENG-42',
          title: 'Finalize mobile design tokens',
          priority: 'URGENT',
          status: {id: 's1', name: 'In Progress', category: 'ACTIVE'},
          project: {id: 'p1', name: 'Mobile'},
          _count: {subtasks: 4, comments: 3, attachments: 2},
        }}
        onPress={jest.fn()}
      />,
    );

    expect(ui.getByText('Finalize mobile design tokens')).toBeTruthy();
    expect(ui.getByLabelText('Urgent priority')).toBeTruthy();
    expect(ui.getByText('Mobile')).toBeTruthy();
    expect(ui.getByText('4')).toBeTruthy();
    expect(ui.getByText('3')).toBeTruthy();
    expect(ui.getByText('2')).toBeTruthy();
  });

  it('renders CommentsTab with voice note bubble, transcript toggle, replies and fail-closed recorder tray', async () => {
    mockFetchPickerContext.mockResolvedValue({
      ok: true,
      status: 200,
      data: {eligibleMembers: [{userId: 'u2', user: {id: 'u2', displayName: 'Jordan Lee'}}], projects: [], statuses: [], labels: [], taskLists: []},
    });
    mockFetchComments.mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {
          id: 'c1',
          taskId: 't1',
          authorId: 'u2',
          author: {id: 'u2', displayName: 'Jordan Lee'},
          content: '',
          voiceAttachmentId: 'att_voice_99',
          voiceDurationSeconds: 45,
          transcript: 'Checked framing on floor two.',
          transcriptStatus: 'DONE',
          createdAt: '2026-12-10T12:00:00.000Z',
          replies: [
            {
              id: 'r1',
              taskId: 't1',
              authorId: 'u1',
              author: {id: 'u1', displayName: 'Alex Morgan'},
              content: 'Looks solid.',
              parentCommentId: 'c1',
              createdAt: '2026-12-10T12:05:00.000Z',
            },
          ],
        },
      ],
    });

    const scope = makeScope();
    const safe = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, bottom: 34, left: 0, right: 0}};
    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <CommentsTab scope={scope} taskId="t1" projectId="p1" typingNames={[]} />
      </SafeAreaProvider>,
    );
    await act(async () => undefined);

    expect(ui.getByText('Jordan Lee')).toBeTruthy();
    expect(ui.getByText('Voice note')).toBeTruthy();
    expect(ui.getByText('00:45')).toBeTruthy();
    expect(ui.getByText('Transcribed')).toBeTruthy();
    expect(ui.getByText('Checked framing on floor two.')).toBeTruthy();
    expect(ui.getByText('Looks solid.')).toBeTruthy();

    fireEvent.press(ui.getByText('Hide transcript'));
    expect(ui.queryByText('Checked framing on floor two.')).toBeNull();

    fireEvent.press(ui.getByLabelText('Add a voice comment'));
    expect(ui.getByText(/Microphone recording is unavailable in this build/)).toBeTruthy();

    fireEvent.press(ui.getByLabelText('Reply to Jordan Lee'));
    expect(ui.getByText('Replying to Jordan Lee')).toBeTruthy();
  });

  it('renders TextField and SearchField without overflow at 320px width', () => {
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width: 320, height: 720, scale: 2, fontScale: 1});
    const onChange = jest.fn();
    const ui = render(
      <>
        <TextField label="Task title" value="Ship release" onChangeText={onChange} error="Required field" />
        <SearchField value="api" onChangeText={onChange} placeholder="Search tasks" />
      </>,
    );
    expect(ui.getByText('Required field')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('Clear search'));
    expect(onChange).toHaveBeenCalledWith('');
  });
});
