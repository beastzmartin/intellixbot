import {act, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {ApprovalRow} from '../../src/features/approvals/components/ApprovalRow';
import {ApprovalDetailScreen} from '../../src/features/approvals/screens/ApprovalDetailScreen';
import {ApprovalsInboxScreen} from '../../src/features/approvals/screens/ApprovalsInboxScreen';
import type {ApprovalDetails, ApprovalInboxItem} from '../../src/features/approvals/types';
import {IdeaConvertScreen} from '../../src/features/ideas/screens/IdeaConvertScreen';
import {IdeaDetailScreen} from '../../src/features/ideas/screens/IdeaDetailScreen';
import {IdeasHomeScreen} from '../../src/features/ideas/screens/IdeasHomeScreen';
import type {IdeaItem, IdeaMeta} from '../../src/features/ideas/types';
import type {ProjectDetail, ProjectRow} from '../../src/features/projects/schemas';
import {ProjectDetailScreen} from '../../src/features/projects/screens/ProjectDetailScreen';
import {ProjectsHomeScreen} from '../../src/features/projects/screens/ProjectsHomeScreen';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import type {OutboxMutation} from '../../src/infrastructure/offline';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockSetOptions = jest.fn();
const mockSetParams = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
    setOptions: mockSetOptions,
    setParams: mockSetParams,
  }),
  useFocusEffect: jest.fn(),
}));

jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

jest.mock('../../src/infrastructure/offline/useConnectivity', () => ({
  useIsOnline: jest.fn(() => true),
}));

jest.mock('../../src/infrastructure/realtime', () => ({
  realtimeClient: {joinChannel: jest.fn(), leaveChannel: jest.fn()},
  useRealtimeEventSubscription: jest.fn(),
}));

let mockCapabilities: Record<string, boolean> = {
  'projects.read': true,
  'projects.create': true,
  'projects.update': true,
  'projects.manage': true,
  'projects.activity': true,
  'approvals.read': true,
  'approvals.decide': true,
  'ideas.read': true,
  'ideas.create': true,
  'ideas.promote': true,
  'ai.tasks': true,
  'hrms.leaveApprove': false,
  'hrms.workforceApprove': false,
};

jest.mock('../../src/access/usePermission', () => ({
  useCapability: (cap: string) => (mockCapabilities[cap] ? 'allowed' : 'denied'),
}));

let mockOutboxItems: OutboxMutation[] = [];
const mockDismissQueuedDecision = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/infrastructure/offline', () => {
  const actual = jest.requireActual('../../src/infrastructure/offline');
  return {
    ...actual,
    outboxQueue: {
      ensureLoaded: jest.fn().mockResolvedValue(undefined),
      subscribe: (cb: (items: OutboxMutation[]) => void) => {
        cb(mockOutboxItems);
        return () => undefined;
      },
      enqueue: jest.fn().mockResolvedValue(undefined),
    },
  };
});

jest.mock('../../src/features/approvals/services/approvalOfflineService', () => {
  const actual = jest.requireActual('../../src/features/approvals/services/approvalOfflineService');
  return {
    ...actual,
    dismissQueuedDecision: (...args: unknown[]) => mockDismissQueuedDecision(...args),
  };
});

let mockProjectRows: ProjectRow[] = [];
let mockProjectDetail: ProjectDetail | null = null;
let mockApprovalDetail: ApprovalDetails | null = null;
let mockApprovalsList: ApprovalInboxItem[] = [];
let mockIdeaList: IdeaItem[] = [];
let mockIdeaMeta: IdeaMeta | null = null;
let mockIdeaDetail: IdeaItem | null = null;
let mockConvertPrefill: Record<string, unknown> | null = null;

jest.mock('../../src/infrastructure/offline/useCachedScopedQuery', () => ({
  useCachedScopedQuery: (args: {key: ReadonlyArray<unknown>}) => {
    const tag = String(args.key[0] ?? '');
    if (tag === 'projects-summary') {
      return {
        status: 'ready',
        isFromCache: false,
        data: {
          totalProjects: mockProjectRows.length,
          activeProjects: mockProjectRows.length,
          completedProjects: 0,
          overdueProjects: 0,
          onHoldProjects: 0,
          upcomingDeadlines: 1,
        },
        error: null,
        refreshing: false,
        refresh: jest.fn(),
      };
    }
    if (tag === 'projects') {
      return {
        status: 'ready',
        isFromCache: false,
        data: mockProjectRows,
        error: null,
        refreshing: false,
        refresh: jest.fn(),
      };
    }
    if (tag === 'project') {
      return {
        status: 'ready',
        isFromCache: false,
        data: mockProjectDetail,
        error: null,
        refreshing: false,
        refresh: jest.fn(),
      };
    }
    return {status: 'ready', isFromCache: false, data: null, error: null, refreshing: false, refresh: jest.fn()};
  },
}));

jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {
    ...actual,
    useScopedQuery: (args: {key: ReadonlyArray<unknown>}) => {
      const tag = String(args.key[0] ?? '');
      if (tag === 'ideas' && args.key[1] === 'prefill') {
        return {status: 'ready', data: mockConvertPrefill, error: null, refreshing: false, refresh: jest.fn()};
      }
      if (tag === 'ideas' && args.key[1] === 'meta') {
        return {status: 'ready', data: mockIdeaMeta, error: null, refreshing: false, refresh: jest.fn()};
      }
      if (tag === 'workspace' && args.key[1] === 'projects') {
        return {status: 'ready', data: [{id: 'proj_1', name: 'Operations Core'}], error: null, refreshing: false, refresh: jest.fn()};
      }
      if (tag === 'approvals') {
        return {
          status: 'ready',
          data: {metrics: {totalRequests: 2, pendingRequests: 1, awaitingMyApproval: 1, approvedRequests: 1}},
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      return {status: 'ready', data: [], error: null, refreshing: false, refresh: jest.fn()};
    },
  };
});

jest.mock('../../src/features/approvals/hooks/useApprovals', () => ({
  useApprovalInbox: () => ({
    canRead: true,
    isFromCache: false,
    cached: null,
    dashboard: {data: {metrics: {totalRequests: mockApprovalsList.length, pendingRequests: 1, awaitingMyApproval: 1, approvedRequests: 1}}},
    list: {
      status: 'ready',
      items: mockApprovalsList,
      total: mockApprovalsList.length,
      hasMore: false,
      error: null,
      refreshing: false,
      loadingMore: false,
      refresh: jest.fn(),
      loadMore: jest.fn(),
    },
  }),
  useApprovalDetail: () => ({
    canRead: true,
    isFromCache: false,
    query: {status: 'ready', data: mockApprovalDetail, error: null, refreshing: false, refresh: jest.fn()},
    detail: mockApprovalDetail,
    refreshAll: jest.fn(),
  }),
}));

jest.mock('../../src/features/ideas/hooks/useIdeas', () => ({
  useIdeasInbox: () => ({
    canRead: true,
    meta: {data: mockIdeaMeta},
    list: {
      status: 'ready',
      items: mockIdeaList,
      total: mockIdeaList.length,
      hasMore: false,
      error: null,
      refreshing: false,
      loadingMore: false,
      refresh: jest.fn(),
      loadMore: jest.fn(),
    },
    cached: null,
    drafts: [],
    reloadDrafts: jest.fn(),
  }),
  useIdeaDetail: () => ({
    canRead: true,
    isFromCache: false,
    query: {status: 'ready', data: mockIdeaDetail, error: null, refreshing: false, refresh: jest.fn()},
    meta: {data: mockIdeaMeta},
    idea: mockIdeaDetail,
    comments: {data: {items: [], meta: {totalPages: 1, total: 0}}},
    suggestions: {data: {items: [], meta: {totalPages: 1, total: 0}}},
    attachments: {data: []},
    history: {data: []},
    activity: {data: {items: []}},
    refreshAll: jest.fn(),
  }),
}));

const mockSubmitApprovalDecision = jest.fn().mockResolvedValue({ok: true, data: {}});
jest.mock('../../src/features/approvals/api/approvalsApi', () => ({
  addApprovalComment: jest.fn().mockResolvedValue({ok: true}),
  submitApprovalDecision: (...args: unknown[]) => mockSubmitApprovalDecision(...args),
  delegateApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  reassignApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  escalateApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  overrideApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  resubmitApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  withdrawApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  cancelApprovalRequest: jest.fn().mockResolvedValue({ok: true}),
  retryBlockedApprovers: jest.fn().mockResolvedValue({ok: true}),
  retryApprovalActions: jest.fn().mockResolvedValue({ok: true}),
}));

const mockConvertIdeaToTask = jest.fn().mockResolvedValue({ok: true, data: {linkedTaskId: 'task_new'}});
jest.mock('../../src/features/ideas/api/ideasApi', () => ({
  toggleIdeaVote: jest.fn().mockResolvedValue({ok: true}),
  toggleIdeaFollow: jest.fn().mockResolvedValue({ok: true}),
  convertIdeaToTask: (...args: unknown[]) => mockConvertIdeaToTask(...args),
  fetchIdeaAiTaskPlan: jest.fn().mockResolvedValue({ok: true, data: {drafts: []}}),
  fetchIdeaConversionPrefill: jest.fn(),
  fetchWorkspaceProjects: jest.fn(),
  addIdeaComment: jest.fn().mockResolvedValue({ok: true}),
  updateIdeaComment: jest.fn().mockResolvedValue({ok: true}),
  deleteIdeaComment: jest.fn().mockResolvedValue({ok: true}),
  toggleIdeaReaction: jest.fn().mockResolvedValue({ok: true}),
  moveIdea: jest.fn().mockResolvedValue({ok: true}),
  archiveIdea: jest.fn().mockResolvedValue({ok: true}),
  restoreIdea: jest.fn().mockResolvedValue({ok: true}),
  deleteIdea: jest.fn().mockResolvedValue({ok: true}),
  retryIdeaConversion: jest.fn().mockResolvedValue({ok: true}),
  cancelIdeaConversion: jest.fn().mockResolvedValue({ok: true}),
  fetchIdeaVoters: jest.fn().mockResolvedValue({ok: true, data: []}),
}));

jest.mock('../../src/features/projects/tabs/OverviewTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {OverviewTab: () => ReactLib.createElement(RnView, {testID: 'tab-overview'})};
});
jest.mock('../../src/features/projects/tabs/StructureTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {StructureTab: () => ReactLib.createElement(RnView, {testID: 'tab-tasks'})};
});
jest.mock('../../src/features/projects/tabs/MilestonesTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {MilestonesTab: () => ReactLib.createElement(RnView, {testID: 'tab-milestones'})};
});
jest.mock('../../src/features/projects/tabs/PeopleTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {PeopleTab: () => ReactLib.createElement(RnView, {testID: 'tab-people'})};
});
jest.mock('../../src/features/projects/tabs/FilesTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {FilesTab: () => ReactLib.createElement(RnView, {testID: 'tab-files'})};
});
jest.mock('../../src/features/projects/tabs/DiscussionTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {DiscussionTab: () => ReactLib.createElement(RnView, {testID: 'tab-discussion'})};
});
jest.mock('../../src/features/projects/tabs/ActivityReportsTab', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {ActivityReportsTab: () => ReactLib.createElement(RnView, {testID: 'tab-activity'})};
});

const safeMetrics = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 20, bottom: 20, left: 0, right: 0}};

const scope: ConfirmedScope = {
  epoch: 1,
  accountId: 'acc_1',
  workspaceId: 'ws_1',
  workspaceName: 'Acme Corp',
  workspaceType: 'ORGANIZATION',
  isPersonal: false,
  isOwner: true,
  organizationId: 'org_1',
  organizationName: 'Acme Corp',
  memberType: 'EMPLOYEE',
  roleName: 'Owner',
  grants: new Set(Object.keys(mockCapabilities)),
  confirmedAt: Date.now(),
};

function renderWithScope(node: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={safeMetrics}>
      <ScopeContext.Provider value={scope}>{node}</ScopeContext.Provider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOutboxItems = [];
  mockCapabilities = {
    'projects.read': true,
    'projects.create': true,
    'projects.update': true,
    'projects.manage': true,
    'projects.activity': true,
    'approvals.read': true,
    'approvals.decide': true,
    'ideas.read': true,
    'ideas.create': true,
    'ideas.promote': true,
    'ai.tasks': true,
    'hrms.leaveApprove': false,
    'hrms.workforceApprove': false,
  };
});

describe('Projects redesign verification', () => {
  it('renders long project name, owner/deadline context, known vs unknown progress, preserves 7 detail tabs, and isolates overflow tap', async () => {
    const ts = '2026-12-01T00:00:00.000Z';
    mockProjectRows = [
      {
        id: 'proj_long',
        workspaceId: 'ws_1',
        name: 'Enterprise Multi-Region Data Synchronization & Compliance Rollout Phase II',
        status: 'ACTIVE',
        priority: 'HIGH',
        progress: 68,
        dueDate: '2026-12-28T00:00:00.000Z',
        owner: {id: 'u_2', displayName: 'Asha Rao'},
        taskCount: 15,
        completedTaskCount: 10,
        memberCount: 6,
        currentUserPermissions: {edit_project: true, view_reports: true},
        createdAt: ts,
        updatedAt: ts,
      },
      {
        id: 'proj_unknown',
        workspaceId: 'ws_1',
        name: 'Exploratory Hardware Pilot',
        status: 'ACTIVE',
        priority: 'MEDIUM',
        progress: null,
        owner: {id: 'u_3', displayName: 'Karan Mehta'},
        taskCount: 0,
        completedTaskCount: 0,
        memberCount: 2,
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = renderWithScope(<ProjectsHomeScreen navigation={nav} />);
    await act(async () => undefined);

    expect(ui.getByText('Enterprise Multi-Region Data Synchronization & Compliance Rollout Phase II')).toBeTruthy();
    expect(ui.getByText(/Asha Rao/)).toBeTruthy();
    expect(ui.getByText('68%')).toBeTruthy();
    expect(ui.getByText('Exploratory Hardware Pilot')).toBeTruthy();
    expect(ui.getByText('Not set')).toBeTruthy();
    expect(ui.getByLabelText('Progress not tracked yet')).toBeTruthy();

    // Tapping overflow opens menu without opening project detail
    fireEvent.press(
      ui.getByLabelText('Actions for Enterprise Multi-Region Data Synchronization & Compliance Rollout Phase II'),
    );
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(ui.getByText('Edit project')).toBeTruthy();
    ui.unmount();
  });

  it('suppresses project edit action when edit capability is denied and carries progress hierarchy across ProjectDetail tabs', async () => {
    const ts = '2026-12-01T00:00:00.000Z';
    mockCapabilities = {...mockCapabilities, 'projects.update': false, 'projects.manage': false};
    mockProjectRows = [
      {
        id: 'proj_restricted',
        workspaceId: 'ws_1',
        name: 'Read-only Project',
        status: 'ACTIVE',
        priority: 'LOW',
        progress: 40,
        currentUserPermissions: {edit_project: false},
        createdAt: ts,
        updatedAt: ts,
      },
    ];

    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const listUi = renderWithScope(<ProjectsHomeScreen navigation={nav} />);
    await act(async () => undefined);
    fireEvent.press(listUi.getByLabelText('Actions for Read-only Project'));
    expect(listUi.getByText('Open tasks')).toBeTruthy();
    expect(listUi.queryByText('Edit project')).toBeNull();
    listUi.unmount();

    mockProjectDetail = {
      id: 'proj_1',
      workspaceId: 'ws_1',
      name: 'Graphite Core Launch',
      description: 'Core delivery',
      status: 'ACTIVE',
      priority: 'HIGH',
      progress: null,
      owner: {id: 'u_1', displayName: 'Maya Patel'},
      dueDate: '2026-12-30T00:00:00.000Z',
      currentUserPermissions: {edit_project: true, view_reports: true},
      createdAt: ts,
      updatedAt: ts,
    };

    const detailUi = renderWithScope(
      <ProjectDetailScreen
        navigation={nav}
        route={{key: 'ProjectDetail', name: 'ProjectDetail', params: {projectId: 'proj_1', workspaceId: 'ws_1'}} as never}
      />,
    );
    await act(async () => undefined);

    expect(detailUi.getByText('Graphite Core Launch')).toBeTruthy();
    expect(detailUi.getByText('Not set')).toBeTruthy();
    expect(detailUi.getByLabelText('Progress not tracked yet')).toBeTruthy();
    for (const label of ['Overview', 'Tasks', 'Discussion', 'Files', 'Milestones', 'People', 'Reports']) {
      expect(detailUi.getByText(label)).toBeTruthy();
    }
    fireEvent.press(detailUi.getByText('Milestones'));
    expect(detailUi.getByTestId('tab-milestones')).toBeTruthy();
    detailUi.unmount();
  });
});

describe('Approvals redesign verification', () => {
  const delegatedItem: ApprovalInboxItem = {
    id: 'apr_del',
    title: 'Release Vendor Payment',
    status: 'PENDING',
    displayStatus: 'DELEGATED',
    priority: 'HIGH',
    isOverdue: true,
    escalatedAt: new Date(Date.now() - 1200_000).toISOString(),
    currentStage: 1,
    totalStages: 2,
    submissionVersion: 1,
    requestedAt: new Date(Date.now() - 3600_000).toISOString(),
    dueAt: new Date(Date.now() - 600_000).toISOString(),
    requester: {id: 'u_req', displayName: 'Neha Singh', avatarUrl: null},
    task: {id: 'task_9', title: 'Release Vendor Payment', taskKey: 'FIN-9', priority: 'URGENT'},
    currentApprovers: [],
    currentLevels: [],
    canDecide: true,
    bulkAllowed: false,
  };

  it('shows overdue, escalated, delegated states, unsent offline badge on inbox + detail, isolates overflow tap, and validates required reason in action sheet', async () => {
    mockOutboxItems = [
      {
        localMutationId: 'mut_1',
        kind: 'approval.decision',
        accountId: 'acc_1',
        workspaceId: 'ws_1',
        path: '/workspaces/ws_1/approvals/apr_del/decisions',
        method: 'POST',
        payload: {approvalId: 'apr_del', decision: 'APPROVE', comment: 'Looks good'},
        createdAt: new Date().toISOString(),
        retryCount: 0,
        status: 'pending',
        idempotencyKey: 'idem_1',
      } as unknown as OutboxMutation,
    ];
    mockApprovalsList = [delegatedItem];

    const nav = {navigate: mockNavigate, goBack: mockGoBack, setOptions: mockSetOptions} as never;
    const inboxUi = renderWithScope(<ApprovalsInboxScreen navigation={nav} route={{} as never} />);
    await act(async () => undefined);

    expect(inboxUi.getByText('Waiting on your decision · 1 request')).toBeTruthy();
    expect(inboxUi.getByText('Release Vendor Payment')).toBeTruthy();
    expect(inboxUi.getByText(/Neha Singh/)).toBeTruthy();
    expect(inboxUi.getByText(/overdue/i)).toBeTruthy();
    expect(inboxUi.getByText('Escalated')).toBeTruthy();
    expect(inboxUi.getByText('Delegated')).toBeTruthy();
    expect(inboxUi.getByText('Unsent offline: Approve (not confirmed)')).toBeTruthy();

    // Tapping overflow opens ActionMenuSheet without opening ApprovalDetail
    fireEvent.press(inboxUi.getByLabelText('Actions for Release Vendor Payment'));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(inboxUi.getByText('Open linked task')).toBeTruthy();
    expect(inboxUi.getByText('Dismiss unsent offline note')).toBeTruthy();

    fireEvent.press(inboxUi.getByText('My requests'));
    expect(inboxUi.getByText('Submitted by you · 1 request')).toBeTruthy();
    fireEvent.press(inboxUi.getByText('History'));
    expect(inboxUi.getByText('Past & resolved · 1 request')).toBeTruthy();
    inboxUi.unmount();

    // ApprovalDetailScreen renders distinct unsent offline notice + Server-confirmed decisions header
    mockApprovalDetail = {
      id: 'apr_del',
      workspaceId: 'ws_1',
      title: 'Release Vendor Payment',
      status: 'DELEGATED',
      displayStatus: 'DELEGATED',
      priority: 'HIGH',
      escalatedAt: delegatedItem.escalatedAt,
      currentStage: 1,
      totalStages: 2,
      submissionVersion: 1,
      requestedAt: delegatedItem.requestedAt,
      dueAt: delegatedItem.dueAt,
      requester: delegatedItem.requester,
      task: {
        id: 'task_9',
        title: 'Release Vendor Payment',
        taskKey: 'FIN-9',
        priority: 'URGENT',
        description: 'Wire final vendor milestone',
        attachments: [],
        assignments: [],
        checklists: [],
        customValues: [],
        proofSubmissions: [],
      },
      levels: [
        {
          nodeId: 'n_1',
          stageId: 'stg_1',
          levelNumber: 1,
          name: 'Finance lead',
          mode: 'ANY',
          status: 'PENDING',
          carriedOver: false,
          approvers: [
            {
              id: 'seat_1',
              userId: 'usr_1',
              user: {id: 'usr_1', displayName: 'Muzammil'},
              status: 'PENDING',
              source: 'DELEGATION',
              originalName: 'Lead Two',
              assignedAt: new Date().toISOString(),
              isExternal: false,
            },
          ],
          expected: [],
          reviewChecklist: [],
          requireComment: true,
          requireProof: false,
          allowDelegation: false,
          allowReassign: false,
          allowEscalate: false,
        },
      ],
      workflowStages: [],
      decisions: [
        {
          id: 'dec_1',
          stageId: 'stg_0',
          decision: 'APPROVE',
          comment: 'Stage 0 approved',
          decidedAt: new Date(Date.now() - 1800_000).toISOString(),
          submissionVersion: 1,
          approver: {id: 'u_prev', displayName: 'Prior Reviewer'},
          isOverride: false,
        },
      ],
      comments: [],
      timeline: [],
      submissions: [],
      actions: {
        approve: true,
        requestChanges: true,
        reject: true,
        requestProof: false,
        comment: true,
        delegate: false,
        reassign: false,
        escalate: false,
        override: false,
        cancel: false,
        retryBlocked: false,
        retryActions: false,
        withdraw: false,
        resubmit: false,
        stageId: 'stg_1',
      },
    };

    const detailUi = renderWithScope(
      <ApprovalDetailScreen
        navigation={nav}
        route={{key: 'ApprovalDetail', name: 'ApprovalDetail', params: {approvalId: 'apr_del', workspaceId: 'ws_1'}} as never}
      />,
    );
    await act(async () => undefined);

    expect(detailUi.getByText(/Unsent offline decision \(Approve\) was NOT confirmed/)).toBeTruthy();
    expect(detailUi.getByText('Server-confirmed decisions')).toBeTruthy();
    expect(detailUi.getAllByText('Delegated').length).toBeGreaterThanOrEqual(1);
    expect(detailUi.queryByText('Delegate')).toBeNull();

    // Tapping Request changes opens ApprovalActionSheet with required reason field & confirmation flow
    fireEvent.press(detailUi.getByLabelText('Request changes'));
    expect(detailUi.getByText('Send back for changes')).toBeTruthy();
    expect(detailUi.getByText('What has to change (required)')).toBeTruthy();
    expect(detailUi.getByText('Required before confirming.')).toBeTruthy();
    fireEvent.changeText(detailUi.getByLabelText('What has to change (required)'), 'Attach tax invoice');
    await act(async () => {
      const confirmButtons = detailUi.getAllByLabelText('Request changes');
      const targetBtn = confirmButtons[confirmButtons.length - 1];
      if (targetBtn != null) {
        fireEvent.press(targetBtn);
      }
    });
    expect(mockSubmitApprovalDecision).toHaveBeenCalled();
    detailUi.unmount();
  });

  it('allows direct ApprovalRow rendering cleanly', () => {
    const onPress = jest.fn();
    const onOverflow = jest.fn();
    const rowItem: ApprovalInboxItem = {
      id: 'apr_simple',
      title: 'QA signoff',
      status: 'APPROVED',
      displayStatus: 'APPROVED',
      currentStage: 1,
      totalStages: 1,
      submissionVersion: 1,
      requestedAt: new Date().toISOString(),
      requester: {id: 'u_1', displayName: 'Dev'},
      task: {id: 't_1', title: 'QA signoff'},
      currentApprovers: [],
      currentLevels: [],
      canDecide: false,
      bulkAllowed: false,
    };
    const rowUi = renderWithScope(<ApprovalRow item={rowItem} onPress={onPress} onOverflow={onOverflow} />);
    fireEvent.press(rowUi.getByLabelText('Actions for QA signoff'));
    expect(onOverflow).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
    rowUi.unmount();
  });
});

describe('Ideas redesign verification', () => {
  const nowIso = '2026-12-10T00:00:00.000Z';

  beforeEach(() => {
    mockIdeaMeta = {
      stages: [
        {id: 'st_1', name: 'Discovery', kind: 'OPEN', color: 'info', position: 0},
        {id: 'st_done', name: 'Shipped', kind: 'CONVERTED', color: 'success', position: 1},
      ],
      categories: ['Workflow'],
      departments: [{id: 'dep_1', name: 'Ops', canShare: false}],
      tags: ['automation'],
      reactions: [],
      permissions: {},
      members: [],
    };
  });

  it('renders excerpt + space/stage line, omits zero engagement signals, exposes destination link on converted idea without firing card press, and gates overflow', async () => {
    const convertedIdea: IdeaItem = {
      id: 'idea_conv',
      authorId: 'u_1',
      title: 'Auto-triage nightly attendance anomalies',
      excerpt: 'Group missed punch alerts into one morning digest.',
      description: 'Full detail text.',
      category: 'Workflow',
      priority: 'HIGH',
      visibility: 'PRIVATE',
      requiresApproval: true,
      conversionMode: 'MANUAL',
      position: 0,
      reviewStatus: 'APPROVED',
      conversionState: 'SUCCEEDED',
      stageId: 'st_done',
      linkedTaskId: 'task_42',
      linkedTask: {
        id: 'task_42',
        taskKey: 'OPS-42',
        title: 'Build anomaly digest',
        progress: 50,
        statusName: 'In Progress',
        completed: false,
        removed: false,
      },
      voteCount: 7,
      commentCount: 3,
      suggestionCount: 0,
      attachmentCount: 0,
      voted: true,
      following: false,
      tags: [],
      sharedDepartments: [],
      createdAt: nowIso,
      capabilities: {vote: true, promote: false, comment: true, review: false, edit: false, archive: false, delete: false, move: false, submitReview: false, assignReviewer: false, schedule: false, suggest: false, share: false},
    };

    const quietRestrictedIdea: IdeaItem = {
      id: 'idea_quiet',
      authorId: 'u_1',
      title: 'Minimal dark surface option',
      excerpt: '',
      description: '',
      category: 'UX',
      priority: 'MEDIUM',
      visibility: 'WORKSPACE',
      requiresApproval: false,
      conversionMode: 'MANUAL',
      position: 1,
      reviewStatus: 'NONE',
      conversionState: 'NONE',
      stageId: 'st_1',
      linkedTaskId: null,
      voteCount: 0,
      commentCount: 0,
      suggestionCount: 0,
      attachmentCount: 0,
      voted: false,
      following: false,
      tags: [],
      sharedDepartments: [],
      createdAt: nowIso,
      capabilities: {vote: false, promote: false, comment: false, review: false, edit: false, archive: false, delete: false, move: false, submitReview: false, assignReviewer: false, schedule: false, suggest: false, share: false},
    };

    mockIdeaList = [convertedIdea, quietRestrictedIdea];
    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = renderWithScope(<IdeasHomeScreen navigation={nav} route={{} as never} />);
    await act(async () => undefined);

    expect(ui.getByText('Auto-triage nightly attendance anomalies')).toBeTruthy();
    expect(ui.getByText('Group missed punch alerts into one morning digest.')).toBeTruthy();
    expect(ui.getByText('Sketchpad · Shipped')).toBeTruthy();
    expect(ui.getByText('7 votes')).toBeTruthy();
    expect(ui.getByText('3 comments')).toBeTruthy();

    // Destination link opens TaskDetail directly without opening IdeaDetail
    fireEvent.press(ui.getByLabelText('Open OPS-42 · Build anomaly digest'));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('TaskDetail', {taskId: 'task_42', workspaceId: 'ws_1'});

    mockNavigate.mockClear();
    // Trailing overflow opens role-gated menu without opening IdeaDetail
    fireEvent.press(ui.getByLabelText('More actions for Auto-triage nightly attendance anomalies'));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(ui.getByText('Remove vote')).toBeTruthy();
    expect(ui.queryByText('Convert to task')).toBeNull();

    // Zero engagement signals and suppressed overflow on restricted quiet idea
    expect(ui.getByText('Open floor · Discovery')).toBeTruthy();
    expect(ui.queryByText('0 votes')).toBeNull();
    expect(ui.queryByLabelText('More actions for Minimal dark surface option')).toBeNull();
    ui.unmount();
  });

  it('shows destination link fallback in IdeaDetailScreen and enforces share confirmation on IdeaConvertScreen', async () => {
    mockIdeaDetail = {
      id: 'idea_conv',
      authorId: 'u_1',
      title: 'Auto-triage nightly attendance anomalies',
      excerpt: 'Digest anomalies.',
      description: 'Digest anomalies into one summary.',
      category: 'Workflow',
      priority: 'HIGH',
      visibility: 'PRIVATE',
      requiresApproval: true,
      conversionMode: 'MANUAL',
      position: 0,
      reviewStatus: 'APPROVED',
      conversionState: 'SUCCEEDED',
      stageId: 'st_done',
      linkedTaskId: 'task_fallback_99',
      linkedTask: null,
      voteCount: 2,
      commentCount: 0,
      suggestionCount: 0,
      attachmentCount: 0,
      voted: false,
      following: false,
      tags: ['ops'],
      sharedDepartments: [],
      createdAt: nowIso,
      capabilities: {vote: true, promote: false, comment: true, review: false, edit: false, archive: false, delete: false, move: false, submitReview: false, assignReviewer: false, schedule: false, suggest: false, share: false},
    };

    const nav = {navigate: mockNavigate, goBack: mockGoBack, setOptions: mockSetOptions} as never;
    const detailUi = renderWithScope(
      <IdeaDetailScreen
        navigation={nav}
        route={{key: 'IdeaDetail', name: 'IdeaDetail', params: {ideaId: 'idea_conv', workspaceId: 'ws_1'}} as never}
      />,
    );
    await act(async () => undefined);
    fireEvent.press(detailUi.getByLabelText('Open converted task'));
    expect(mockNavigate).toHaveBeenCalledWith('TaskDetail', {taskId: 'task_fallback_99', workspaceId: 'ws_1'});
    detailUi.unmount();

    mockConvertPrefill = {
      ideaId: 'idea_priv',
      requiresApproval: false,
      approvalSatisfied: true,
      requiresShareConfirmation: true,
      task: {
        title: 'Private workflow improvement',
        description: 'Streamline daily standup note',
        priority: 'MEDIUM',
        projectId: 'proj_1',
      },
    };

    const convertUi = renderWithScope(
      <IdeaConvertScreen
        navigation={nav}
        route={{key: 'IdeaConvert', name: 'IdeaConvert', params: {ideaId: 'idea_priv', workspaceId: 'ws_1'}} as never}
      />,
    );
    await act(async () => undefined);

    const convertBtn = convertUi.getByLabelText('Convert into 1 task');
    expect(convertBtn.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(convertUi.getByLabelText('Confirm sharing private idea'));
    expect(convertUi.getByLabelText('Convert into 1 task').props.accessibilityState?.disabled).toBe(false);
    await act(async () => {
      fireEvent.press(convertUi.getByLabelText('Convert into 1 task'));
    });
    expect(mockConvertIdeaToTask).toHaveBeenCalled();
    convertUi.unmount();
  });
});
