import {act, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {z} from 'zod';

import {organizationAnswers} from '../../../src/access/organizationAnswers';
import {ApprovalDetailScreen} from '../../../src/features/approvals/screens/ApprovalDetailScreen';
import type {ApprovalDetails} from '../../../src/features/approvals/types';
import * as dailyApi from '../../../src/features/daily/api';
import {SearchScreen} from '../../../src/features/daily/screens/SearchScreen';
import * as directoryApi from '../../../src/features/directory/api';
import {DirectoryHomeScreen} from '../../../src/features/directory/screens/DirectoryHomeScreen';
import * as projectsApi from '../../../src/features/projects/api';
import type {ProjectDetail} from '../../../src/features/projects/schemas';
import {DiscussionTab} from '../../../src/features/projects/tabs/DiscussionTab';
import * as collabApi from '../../../src/features/tasks/api/collaboration';
import * as tasksApi from '../../../src/features/tasks/api/tasks';
import {CommentsTab} from '../../../src/features/tasks/detail/CommentsTab';
import {FilesTab} from '../../../src/features/tasks/detail/FilesTab';
import {TimeTrackingSection} from '../../../src/features/tasks/time/TimeTrackingSection';
import {ScopeContext, type ConfirmedScope} from '../../../src/features/workspaces';
import * as cacheStore from '../../../src/infrastructure/offline/cacheStore';
import {useCachedScopedQuery} from '../../../src/infrastructure/offline/useCachedScopedQuery';

const mockNavigate = jest.fn();
const mockSetOptions = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate, setOptions: mockSetOptions}),
  useFocusEffect: jest.fn(),
}));

jest.mock('../../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

jest.mock('../../../src/infrastructure/offline/useConnectivity', () => ({
  useIsOnline: () => true,
}));

jest.mock('../../../src/infrastructure/realtime', () => ({
  realtimeClient: {sendPresence: jest.fn(), joinChannel: jest.fn(), leaveChannel: jest.fn()},
  useRealtimeEventSubscription: jest.fn(),
}));

jest.mock('../../../src/features/tasks/api/collaboration', () => ({
  deleteComment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  deleteAttachment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  fetchComments: jest.fn().mockResolvedValue({ok: true, status: 200, data: []}),
  fetchAttachments: jest.fn().mockResolvedValue({ok: true, status: 200, data: []}),
  fetchPickerContext: jest.fn().mockResolvedValue({ok: true, status: 200, data: {members: []}}),
  fetchFileAsset: jest.fn(),
  linkAssetToTask: jest.fn(),
  postComment: jest.fn(),
  toggleReaction: jest.fn(),
  uploadTaskAttachment: jest.fn(),
}));

jest.mock('../../../src/features/projects/api', () => ({
  deleteProjectComment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  editProjectComment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  fetchProjectComments: jest.fn().mockResolvedValue({ok: true, status: 200, data: {comments: [], lastReadAt: null}}),
  fetchProjectMembers: jest.fn().mockResolvedValue({ok: true, status: 200, data: {items: []}}),
  pinProjectComment: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  postProjectComment: jest.fn(),
  toggleProjectCommentReaction: jest.fn(),
}));

jest.mock('../../../src/features/tasks/api/tasks', () => ({
  deleteTimeEntry: jest.fn().mockResolvedValue({result: {ok: true, data: {}}, stillCurrent: true}),
  fetchActiveTimer: jest.fn().mockResolvedValue({ok: true, status: 200, data: null}),
  fetchTaskTimeEntries: jest.fn().mockResolvedValue({ok: true, status: 200, data: []}),
  startTimer: jest.fn(),
  stopTimer: jest.fn(),
}));

jest.mock('../../../src/features/directory/api', () => ({
  DEPARTMENTS_PAGE_SIZE: 25,
  PEOPLE_PAGE_SIZE: 25,
  loadDepartmentsPage: jest.fn().mockResolvedValue({ok: true, status: 200, data: {items: [], hasMore: false}}),
  loadPeoplePage: jest.fn().mockResolvedValue({ok: true, status: 200, data: {items: [], hasMore: false}}),
  loadTeams: jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    data: [{id: 'tm_1', name: 'Core Platform', description: null, _count: {members: 4}}],
  }),
}));

jest.mock('../../../src/features/daily/api', () => ({
  searchWorkspace: jest.fn().mockResolvedValue({ok: true, status: 200, data: {tasks: [], projects: [], users: []}}),
}));

let mockApprovalDetailData: ApprovalDetails | null = null;
jest.mock('../../../src/features/approvals/hooks/useApprovals', () => ({
  useApprovalDetail: () => ({
    canRead: true,
    isFromCache: false,
    query: {status: 'ready', data: mockApprovalDetailData, error: null, refreshing: false, refresh: jest.fn()},
    detail: mockApprovalDetailData,
    refreshAll: jest.fn(),
  }),
}));

const SAFE_METRICS = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 20, bottom: 20, left: 0, right: 0},
};

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Corp',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Acme Org',
    memberType: 'EMPLOYEE',
    roleName: 'Member',
    grants: new Set([
      'workspace.read',
      'task.read',
      'project.read',
      'approval.read',
      'time.read',
    ]),
    enabledModules: ['tasks', 'projects', 'approvals', 'attendance', 'hrms'],
    memberModuleAccess: {tasks: true, projects: true, approvals: true, attendance: true, hrms: true},
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

function wrapScope(scope: ConfirmedScope, child: React.ReactElement) {
  return render(
    <SafeAreaProvider initialMetrics={SAFE_METRICS}>
      <ScopeContext.Provider value={scope}>{child}</ScopeContext.Provider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  organizationAnswers.clear();
});

describe('DirectoryHomeScreen individual tab isolation', () => {
  it('renders only Teams tab and never calls People/Departments APIs when only directory.teams is allowed', async () => {
    const scope = makeScope();
    organizationAnswers.record('acc_1', 'org_1', 'directory.teams', 'allowed');
    organizationAnswers.record('acc_1', 'org_1', 'directory.people', 'denied');
    organizationAnswers.record('acc_1', 'org_1', 'directory.departments', 'denied');

    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = wrapScope(
      scope,
      <DirectoryHomeScreen
        navigation={nav}
        route={{key: 'DirectoryHome', name: 'DirectoryHome'} as never}
      />,
    );
    await act(async () => undefined);

    expect(directoryApi.loadTeams).toHaveBeenCalledTimes(1);
    expect(directoryApi.loadPeoplePage).not.toHaveBeenCalled();
    expect(directoryApi.loadDepartmentsPage).not.toHaveBeenCalled();
    expect(ui.getByText('Core Platform')).toBeTruthy();
    expect(ui.queryByText('People')).toBeNull();
    expect(ui.queryByText('Departments')).toBeNull();
  });

  it('denies Directory cleanly when capabilities are denied', async () => {
    const scope = makeScope();
    organizationAnswers.record('acc_1', 'org_1', 'directory.teams', 'denied');
    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = wrapScope(
      scope,
      <DirectoryHomeScreen
        navigation={nav}
        route={{key: 'DirectoryHome', name: 'DirectoryHome', params: {segment: 'people'}} as never}
      />,
    );
    await act(async () => undefined);

    expect(directoryApi.loadPeoplePage).not.toHaveBeenCalled();
    expect(directoryApi.loadTeams).not.toHaveBeenCalled();
    expect(ui.getByText('You don’t have access')).toBeTruthy();
  });
});

describe('Fail-closed contextual controls in CommentsTab, FilesTab, DiscussionTab & TimeTrackingSection', () => {
  it('CommentsTab enforces ownership & comment.delete and deletes nested reply by reply ID', async () => {
    (collabApi.fetchComments as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {
          id: 'c_other',
          taskId: 't1',
          authorId: 'acc_2',
          author: {id: 'acc_2', displayName: 'Colleague', avatarUrl: null},
          content: 'Other user comment',
          parentCommentId: null,
          visibility: 'INTERNAL_ONLY',
          voiceAttachmentId: null,
          voiceDurationSeconds: null,
          transcript: null,
          transcriptStatus: null,
          createdAt: '2026-12-12T10:00:00Z',
          updatedAt: null,
          mentions: [],
          reactions: [],
          replies: [
            {
              id: 'r_own',
              taskId: 't1',
              authorId: 'acc_1',
              author: {id: 'acc_1', displayName: 'Self User', avatarUrl: null},
              content: 'My own reply',
              parentCommentId: 'c_other',
              visibility: 'INTERNAL_ONLY',
              voiceAttachmentId: null,
              voiceDurationSeconds: null,
              transcript: null,
              transcriptStatus: null,
              createdAt: '2026-12-12T10:01:00Z',
              updatedAt: null,
              mentions: [],
              reactions: [],
            },
          ],
        },
        {
          id: 'c_own',
          taskId: 't1',
          authorId: 'acc_1',
          author: {id: 'acc_1', displayName: 'Self User', avatarUrl: null},
          content: 'My own top comment',
          parentCommentId: null,
          visibility: 'INTERNAL_ONLY',
          voiceAttachmentId: null,
          voiceDurationSeconds: null,
          transcript: null,
          transcriptStatus: null,
          createdAt: '2026-12-12T10:02:00Z',
          updatedAt: null,
          mentions: [],
          reactions: [],
          replies: [],
        },
      ],
    });

    // Case 1: read-only member without comment.create or actionCapabilities -> fails CLOSED
    const readOnlyScope = makeScope({grants: new Set(['workspace.read', 'task.read'])});
    const uiReadOnly = wrapScope(
      readOnlyScope,
      <CommentsTab scope={readOnlyScope} taskId="t1" projectId={null} typingNames={[]} />,
    );
    await act(async () => undefined);
    expect(uiReadOnly.queryByLabelText('Post comment')).toBeNull();
    expect(uiReadOnly.queryByLabelText(/Delete comment/)).toBeNull();
    uiReadOnly.unmount();

    // Case 2: comment.create ONLY -> own top & own reply can delete, colleague comment cannot
    const commenterScope = makeScope({grants: new Set(['workspace.read', 'task.read', 'comment.create'])});
    const uiCommenter = wrapScope(
      commenterScope,
      <CommentsTab scope={commenterScope} taskId="t1" projectId={null} typingNames={[]} />,
    );
    await act(async () => undefined);

    expect(uiCommenter.queryByLabelText('Delete comment by Colleague')).toBeNull();
    const deleteButtons = uiCommenter.getAllByLabelText('Delete comment by Self User');
    expect(deleteButtons).toHaveLength(2);
    const firstDeleteButton = deleteButtons[0];
    if (firstDeleteButton == null) {
      throw new Error('Expected Delete button for own nested reply');
    }
    fireEvent.press(firstDeleteButton);
    fireEvent.press(uiCommenter.getByLabelText('Delete'));
    await act(async () => undefined);
    expect(collabApi.deleteComment).toHaveBeenCalledWith(commenterScope, 'r_own');
    uiCommenter.unmount();

    // Case 3: empty accountId never matches authorId to unlock Delete even with comment.create
    const blankAccountScope = makeScope({
      accountId: '',
      grants: new Set(['workspace.read', 'task.read', 'comment.create']),
    });
    const uiBlankAccount = wrapScope(
      blankAccountScope,
      <CommentsTab scope={blankAccountScope} taskId="t1" projectId={null} typingNames={[]} />,
    );
    await act(async () => undefined);
    expect(uiBlankAccount.queryByLabelText(/Delete comment/)).toBeNull();
    uiBlankAccount.unmount();
  });

  it('FilesTab hides other-user Delete when only attachment.create is granted', async () => {
    (collabApi.fetchAttachments as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {
          id: 'att_other',
          taskId: 't1',
          uploadedBy: 'acc_other',
          uploader: {id: 'acc_other', displayName: 'Peer', avatarUrl: null},
          originalFileName: 'peer-spec.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1200,
          visibility: 'INTERNAL_ONLY',
          status: 'ATTACHED',
          downloadEnabled: true,
          createdAt: '2026-12-12T08:00:00Z',
        },
        {
          id: 'att_own',
          taskId: 't1',
          uploadedBy: 'acc_1',
          uploader: {id: 'acc_1', displayName: 'Self User', avatarUrl: null},
          originalFileName: 'my-proof.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 900,
          visibility: 'INTERNAL_ONLY',
          status: 'ATTACHED',
          downloadEnabled: true,
          createdAt: '2026-12-12T08:05:00Z',
        },
      ],
    });

    const scope = makeScope({grants: new Set(['workspace.read', 'task.read', 'attachment.create'])});
    const ui = wrapScope(scope, <FilesTab scope={scope} taskId="t1" />);
    await act(async () => undefined);

    expect(ui.queryByLabelText('Remove peer-spec.pdf')).toBeNull();
    expect(ui.getByLabelText('Remove my-proof.pdf')).toBeTruthy();
  });

  it('DiscussionTab hides composer and Pin/Edit/Delete for unauthorized viewers, and restricts Pin to moderators', async () => {
    (projectsApi.fetchProjectComments as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        lastReadAt: null,
        comments: [
          {
            id: 'pc_own',
            authorId: 'acc_1',
            author: {id: 'acc_1', displayName: 'Self User'},
            parentCommentId: null,
            content: 'Own note',
            isPinned: false,
            isEdited: false,
            createdAt: '2026-12-12T09:00:00Z',
            updatedAt: null,
            isUnread: false,
          },
          {
            id: 'pc_other',
            authorId: 'acc_2',
            author: {id: 'acc_2', displayName: 'Other User'},
            parentCommentId: null,
            content: 'Other note',
            isPinned: false,
            isEdited: false,
            createdAt: '2026-12-12T09:05:00Z',
            updatedAt: null,
            isUnread: false,
          },
        ],
      },
    });

    const proj: ProjectDetail = {
      id: 'p1',
      workspaceId: 'ws_1',
      name: 'Alpha',
      description: null,
      status: 'ACTIVE',
      priority: 'HIGH',
      progress: 50,
      owner: null,
      dueDate: null,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    };

    const viewerScope = makeScope({grants: new Set(['workspace.read', 'project.read'])});
    const viewerUi = wrapScope(
      viewerScope,
      <DiscussionTab
        scope={viewerScope}
        project={proj}
        perms={{edit_project: false} as never}
        refreshTick={0}
        onRead={jest.fn()}
      />,
    );
    await act(async () => undefined);
    expect(viewerUi.queryByPlaceholderText(/Add a comment|Write/i)).toBeNull();
    expect(viewerUi.queryByText('Pin')).toBeNull();
    expect(viewerUi.queryByText('Delete')).toBeNull();
    viewerUi.unmount();

    const commenterScope = makeScope({
      grants: new Set(['workspace.read', 'project.read', 'comment.create']),
    });
    const commenterUi = wrapScope(
      commenterScope,
      <DiscussionTab
        scope={commenterScope}
        project={proj}
        perms={{view: true, edit_project: false} as never}
        refreshTick={0}
        onRead={jest.fn()}
      />,
    );
    await act(async () => undefined);
    expect(commenterUi.queryByText('Pin')).toBeNull();
    expect(commenterUi.getAllByText('Delete')).toHaveLength(1);
    expect(commenterUi.getAllByText('Edit')).toHaveLength(1);
    commenterUi.unmount();
  });

  it('TimeTrackingSection allows Delete only on own entries unless time.manageOthers is granted', async () => {
    (tasksApi.fetchTaskTimeEntries as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      data: [
        {
          id: 'te_own',
          taskId: 't1',
          userId: 'acc_1',
          workspaceId: 'ws_1',
          startedAt: '2026-12-12T08:00:00Z',
          endedAt: '2026-12-12T09:00:00Z',
          durationSeconds: 3600,
          entryType: 'TIMER',
          description: null,
          isBillable: false,
          approvalStatus: null,
          user: {id: 'acc_1', displayName: 'Self User', avatarUrl: null},
        },
        {
          id: 'te_other',
          taskId: 't1',
          userId: 'acc_2',
          workspaceId: 'ws_1',
          startedAt: '2026-12-12T10:00:00Z',
          endedAt: '2026-12-12T11:00:00Z',
          durationSeconds: 3600,
          entryType: 'TIMER',
          description: null,
          isBillable: false,
          approvalStatus: null,
          user: {id: 'acc_2', displayName: 'Other User', avatarUrl: null},
        },
      ],
    });

    const scope = makeScope({
      grants: new Set(['workspace.read', 'task.read', 'time_tracking.read', 'time_tracking.create']),
    });
    const ui = wrapScope(scope, <TimeTrackingSection scope={scope} taskId="t1" />);
    await act(async () => undefined);

    expect(ui.getAllByLabelText('Delete time entry')).toHaveLength(1);
  });
});

describe('Screen-level authorization and cross-workspace snapshot isolation', () => {
  it('blocks SearchScreen for external client and avoids API calls', async () => {
    const extScope = makeScope({
      grants: new Set(['workspace.read', 'search.read']),
      memberType: 'EXTERNAL_CLIENT',
    });
    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = wrapScope(
      extScope,
      <SearchScreen
        navigation={nav}
        route={{key: 'Search', name: 'Search'} as never}
      />,
    );
    await act(async () => undefined);
    expect(dailyApi.searchWorkspace).not.toHaveBeenCalled();
    expect(ui.getByText('Search is not available for your role in this workspace.')).toBeTruthy();
  });

  it('ApprovalDetailScreen blocks linked task navigation without tasks.read and hides Approve/Reject when approvals.decide is denied', async () => {
    mockApprovalDetailData = {
      id: 'apr_1',
      workspaceId: 'ws_1',
      title: 'Budget Sign-off',
      status: 'PENDING',
      displayStatus: 'PENDING',
      priority: 'HIGH',
      escalatedAt: null,
      currentStage: 1,
      totalStages: 1,
      submissionVersion: 1,
      requestedAt: '2026-12-12T08:00:00Z',
      dueAt: null,
      requester: {id: 'acc_other', displayName: 'Requester', avatarUrl: null},
      task: {
        id: 'task_99',
        title: 'Secret Finance Task',
        taskKey: 'FIN-99',
        priority: 'HIGH',
        description: null,
        attachments: [],
        assignments: [],
        checklists: [],
        customValues: [],
        proofSubmissions: [],
      },
      levels: [],
      workflowStages: [],
      decisions: [],
      comments: [],
      timeline: [],
      submissions: [],
      actions: {
        approve: true,
        requestChanges: true,
        reject: true,
        requestProof: false,
        comment: false,
        delegate: false,
        reassign: false,
        escalate: false,
        override: false,
        cancel: false,
        retryBlocked: false,
        retryActions: false,
        withdraw: true,
        resubmit: false,
      },
    };

    const restrictedScope = makeScope({
      grants: new Set(['workspace.read', 'approval.read']),
    });
    const nav = {navigate: mockNavigate, setOptions: mockSetOptions} as never;
    const ui = wrapScope(
      restrictedScope,
      <ApprovalDetailScreen
        navigation={nav}
        route={{key: 'ApprovalDetail', name: 'ApprovalDetail', params: {approvalId: 'apr_1', workspaceId: 'ws_1'}} as never}
      />,
    );
    await act(async () => undefined);

    expect(ui.queryByLabelText('Open task Secret Finance Task')).toBeNull();
    expect(ui.getByText(/Linked task details are hidden by your workspace permissions/i)).toBeTruthy();
    expect(ui.queryByText('Approve')).toBeNull();
    expect(ui.queryByText('Reject')).toBeNull();
  });

  it('useCachedScopedQuery drops previous-workspace cached snapshot immediately when workspace switches', async () => {
    const readSpy = jest
      .spyOn(cacheStore, 'readScopedCache')
      .mockImplementation(async s =>
        s.workspaceId === 'ws_1'
          ? {
              savedAt: Date.now(),
              accountId: s.accountId,
              workspaceId: s.workspaceId,
              organizationId: s.organizationId,
              payload: {secret: 'WS1_SECRET'},
            }
          : null,
      );

    const stableOfflineLoad = async () => ({
      ok: false as const,
      status: 0,
      isNetworkError: true,
      isCancelled: false,
      problem: {type: 'about:blank', title: 'Offline', status: 0},
    });
    const probeSchema = z.object({secret: z.string()});
    let capturedData: unknown = undefined;
    function Probe({scope}: {scope: ConfirmedScope}) {
      const state = useCachedScopedQuery<{secret: string}>({
        scope,
        key: ['secret-probe'],
        namespace: 'probe',
        schema: probeSchema,
        enabled: true,
        load: stableOfflineLoad,
      });
      capturedData = state.data;
      return null;
    }

    const scope1 = makeScope({epoch: 1, workspaceId: 'ws_1'});
    const scope2 = makeScope({epoch: 2, workspaceId: 'ws_2'});
    const tree = render(<Probe scope={scope1} />);
    await act(async () => undefined);
    expect(capturedData).toEqual({secret: 'WS1_SECRET'});

    tree.rerender(<Probe scope={scope2} />);
    expect(capturedData).toBeNull();
    await act(async () => undefined);
    expect(capturedData).toBeNull();
    readSpy.mockRestore();
  });
});
