import {act, fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import {View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {AiTaskCreatorScreen} from '../../src/features/ai/screens/AiTaskCreatorScreen';
import {MyWorkScreen} from '../../src/features/daily/screens/MyWorkScreen';
import type {TaskDetail, TaskRow} from '../../src/features/tasks/api/schemas';
import {TaskDetailScreen} from '../../src/features/tasks/detail/TaskDetailScreen';
import {CreateTaskSheet} from '../../src/features/tasks/editor/CreateTaskSheet';
import {EditTaskSheet} from '../../src/features/tasks/editor/EditTaskSheet';
import {TaskRowItem} from '../../src/features/tasks/views/TaskRowItem';
import {TasksHomeScreen} from '../../src/features/tasks/views/TasksHomeScreen';
import {BoardView} from '../../src/features/tasks/workspace/BoardView';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';

const mockNavigate = jest.fn();
const mockSetOptions = jest.fn();
const mockDispatch = jest.fn();
const mockBeforeRemoveListeners: Array<(e: {preventDefault: () => void; data?: {action?: unknown}}) => void> = [];

jest.mock('react-native-gesture-handler', () => {
  const ReactLib = require('react');
  const {View: RnView} = require('react-native');
  return {
    Swipeable: ({children}: {children?: unknown}) => ReactLib.createElement(RnView, null, children),
  };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    setOptions: mockSetOptions,
    setParams: jest.fn(),
    dispatch: mockDispatch,
    addListener: jest.fn((event: string, cb: (e: {preventDefault: () => void; data?: {action?: unknown}}) => void) => {
      if (event === 'beforeRemove') {
        mockBeforeRemoveListeners.push(cb);
      }
      return () => undefined;
    }),
  }),
  useFocusEffect: jest.fn(),
  useRoute: () => ({key: 'TasksHome', name: 'TasksHome', params: undefined}),
}));

jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

jest.mock('../../src/infrastructure/offline/useConnectivity', () => ({
  useIsOnline: jest.fn(() => true),
}));

jest.mock('../../src/infrastructure/realtime', () => ({
  realtimeClient: {
    joinChannel: jest.fn(),
    leaveChannel: jest.fn(),
    sendPresence: jest.fn(),
  },
  useRealtimeEventSubscription: jest.fn(),
}));

const mockStartRec = jest.fn();
const mockPauseRec = jest.fn();
const mockResumeRec = jest.fn();
const mockStopRec = jest.fn();

jest.mock('../../src/infrastructure/audio', () => ({
  getAudioRecorder: () => ({
    isAvailable: () => true,
    startRecording: mockStartRec,
    pauseRecording: mockPauseRec,
    resumeRecording: mockResumeRec,
    stopRecording: mockStopRec,
    cancelRecording: jest.fn().mockResolvedValue(undefined),
  }),
  getAudioFilePicker: () => ({
    isAvailable: () => false,
    pickAudioFile: jest.fn(),
  }),
  validateAudioLimits: () => null,
}));

jest.mock('../../src/infrastructure/audio/audioRecorder', () => ({
  SUPPORTED_AUDIO_EXTENSIONS: ['m4a', 'mp3', 'wav'],
  getAudioRecorder: () => ({isAvailable: () => false}),
  getAudioFilePicker: () => ({isAvailable: () => false}),
}));

const mockLoadMyWork = jest.fn();
jest.mock('../../src/features/daily/api', () => ({
  loadMyWork: (...args: unknown[]) => mockLoadMyWork(...args),
}));

const mockFetchAiTaskContext = jest.fn();
const mockGenerateAiTaskDrafts = jest.fn();
const mockCreateAiTasks = jest.fn();
jest.mock('../../src/features/ai/api/aiApi', () => ({
  // The New task sheet asks for AI context on open; an unconfigured mock means "no AI here".
  fetchAiTaskContext: (...args: unknown[]) => mockFetchAiTaskContext(...args) ?? Promise.resolve(null),
  generateAiTaskDrafts: (...args: unknown[]) => mockGenerateAiTaskDrafts(...args),
  createAiTasks: (...args: unknown[]) => mockCreateAiTasks(...args),
  validateAiTaskDrafts: jest.fn().mockImplementation(async (_scope: unknown, drafts: unknown[]) => ({
    stillCurrent: true,
    result: {ok: true, status: 200, data: {ready: true, drafts, warnings: []}},
  })),
  runAiTaskAssist: jest.fn(),
  regenerateAiTaskDraft: jest.fn(),
}));

jest.mock('../../src/features/ai/validation/draftValidator', () => ({
  validateDraftsOnServer: jest.fn().mockImplementation(async (_scope: unknown, drafts: unknown[]) => ({
    ok: true,
    ready: true,
    drafts,
  })),
}));

const mockFetchVoiceCapabilities = jest.fn();
jest.mock('../../src/features/ai/voice/voiceCapabilities', () => ({
  fetchVoiceCapabilities: (...args: unknown[]) => mockFetchVoiceCapabilities(...args),
  languageChips: () => [
    {code: 'auto', label: 'Auto'},
    {code: 'en', label: 'EN'},
  ],
  voiceAvailability: () => ({kind: 'cloud', disclosure: null}),
}));

const mockTranscribeRecordedAudio = jest.fn();
jest.mock('../../src/features/ai/transcription/transcriptionService', () => ({
  transcribeRecordedAudio: (...args: unknown[]) => mockTranscribeRecordedAudio(...args),
}));

const mockSaveAiDraft = jest.fn().mockResolvedValue(undefined);
jest.mock('../../src/features/ai/services/aiDraftStore', () => ({
  loadAiDrafts: jest.fn().mockResolvedValue([]),
  saveAiDraft: (...args: unknown[]) => mockSaveAiDraft(...args),
  deleteAiDraft: jest.fn().mockResolvedValue(undefined),
}));

const mockFetchCreateContext = jest.fn();
const mockCreateUnifiedTask = jest.fn();
const mockFetchTaskDetail = jest.fn();
const mockSaveTaskDraft = jest.fn().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}});
const mockDeleteTaskDraft = jest.fn().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}});
jest.mock('../../src/features/tasks/api/tasks', () => ({
  fetchCreateContext: (...args: unknown[]) => mockFetchCreateContext(...args),
  createUnifiedTask: (...args: unknown[]) => mockCreateUnifiedTask(...args),
  fetchTaskDetail: (...args: unknown[]) => mockFetchTaskDetail(...args),
  saveTaskDraft: (...args: unknown[]) => mockSaveTaskDraft(...args),
  deleteTaskDraft: (...args: unknown[]) => mockDeleteTaskDraft(...args),
  completeTask: jest.fn(),
  reopenTask: jest.fn(),
  archiveTask: jest.fn(),
  restoreTask: jest.fn(),
  trashTask: jest.fn(),
  restoreFromTrash: jest.fn(),
  setTaskLabels: jest.fn(),
}));

const mockFetchPickerContext = jest.fn();
const mockPatchTask = jest.fn();
jest.mock('../../src/features/tasks/api/collaboration', () => ({
  fetchPickerContext: (...args: unknown[]) => mockFetchPickerContext(...args),
  patchTask: (...args: unknown[]) => mockPatchTask(...args),
  createTaskInList: jest.fn(),
  createTaskInProject: jest.fn(),
  duplicateTask: jest.fn(),
  reparentTask: jest.fn(),
  detachTaskLabel: jest.fn(),
  queryWorkspaceTasks: jest.fn(),
  addAssignees: jest.fn().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}}),
  removeAssignee: jest.fn().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}}),
  moveTask: jest.fn().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}}),
  fetchComments: jest.fn().mockResolvedValue({ok: true, status: 200, data: []}),
  fetchTaskAttachments: jest.fn().mockResolvedValue({ok: true, status: 200, data: []}),
}));

const mockSaveDraft = jest.fn().mockResolvedValue(undefined);
const mockLoadDraft = jest.fn().mockResolvedValue(null);
const mockLoadViewPrefs = jest.fn();
jest.mock('../../src/features/tasks/workspace/prefs', () => ({
  DEFAULT_PREFS: {layout: 'list', group: 'due', sort: 'due_asc', tab: 'all'},
  loadViewPrefs: (...args: unknown[]) => mockLoadViewPrefs(...args),
  saveViewPrefs: jest.fn().mockResolvedValue(undefined),
  loadDraft: (...args: unknown[]) => mockLoadDraft(...args),
  saveDraft: (...args: unknown[]) => mockSaveDraft(...args),
}));

const mockQueryTaskPage = jest.fn();
jest.mock('../../src/features/tasks/workspace/api', () => ({
  queryTaskPage: (...args: unknown[]) => mockQueryTaskPage(...args),
  completeTaskQuick: jest.fn(),
  reopenTaskQuick: jest.fn(),
  archiveTaskQuick: jest.fn(),
  trashTaskQuick: jest.fn(),
  patchTaskFields: jest.fn(),
  postTaskMutation: jest.fn(),
}));

jest.mock('../../src/features/tasks/structure/SubtasksSection', () => ({
  SubtasksSection: () => null,
}));
jest.mock('../../src/features/tasks/structure/ChecklistsSection', () => ({
  ChecklistsSection: () => null,
}));
jest.mock('../../src/features/tasks/structure/RelationsSection', () => ({
  RelationsSection: () => null,
}));
jest.mock('../../src/features/tasks/structure/DependenciesSection', () => ({
  DependenciesSection: () => null,
}));
jest.mock('../../src/features/tasks/fields/CustomFieldsSection', () => ({
  CustomFieldsSection: () => null,
}));
jest.mock('../../src/features/tasks/time/TimeTrackingSection', () => ({
  TimeTrackingSection: () => null,
}));
jest.mock('../../src/features/tasks/detail/ScheduleSection', () => ({
  ScheduleSection: () => null,
}));
jest.mock('../../src/features/approvals/components/TaskApprovalSection', () => ({
  TaskApprovalSection: () => null,
}));

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'u1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Engineering',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: true,
    organizationId: 'org_1',
    organizationName: 'Acme Corp',
    memberType: 'OWNER',
    roleName: 'Owner',
    grants: new Set([
      'workspace.read',
      'task.read',
      'task.create',
      'task.update',
      'task.assign',
      'task.complete',
      'task.reopen',
      'task.archive',
      'task.restore',
      'task.delete',
      'tasks.bulk',
      'views.manage',
      'ai.tasks',
      'ai.use',
    ]),
    enabledModules: ['tasks', 'projects', 'ai'],
    memberModuleAccess: {tasks: true, projects: true, ai: true},
    navigationAttendanceAvailable: false,
    navigationHrmsAvailable: false,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  };
}

function withProviders(ui: React.ReactElement, scope: ConfirmedScope = makeScope()): React.ReactElement {
  return (
    <SafeAreaProvider
      initialMetrics={{
        frame: {x: 0, y: 0, width: 390, height: 844},
        insets: {top: 44, bottom: 34, left: 0, right: 0},
      }}
    >
      <ScopeContext.Provider value={scope}>{ui}</ScopeContext.Provider>
    </SafeAreaProvider>
  );
}

const sampleTaskRow: TaskRow = {
  id: 'task-1',
  workspaceId: 'ws_1',
  taskKey: 'ENG-101',
  title: 'Ship mobile release readiness audit before stakeholder review tomorrow morning',
  priority: 'HIGH',
  dueDate: '2020-01-10T00:00:00.000Z',
  isAllDay: true,
  status: {id: 'st-open', name: 'In Progress', category: 'ACTIVE'},
  project: {id: 'proj-1', name: 'Core Platform'},
  assignments: [{userId: 'u2', user: {id: 'u2', displayName: 'Aarav Patel', avatarUrl: null}}],
  checklists: [
    {
      id: 'cl-1',
      title: 'Release',
      items: [
        {id: 'i1', title: 'Smoke tests', isCompleted: true},
        {id: 'i2', title: 'Sign-off', isCompleted: false},
      ],
    },
  ],
  _count: {subtasks: 2, comments: 1, attachments: 0},
};

const sampleTaskDetail: TaskDetail = {
  ...sampleTaskRow,
  version: 3,
  description: 'Audit mobile build pipeline and release checklist.',
  startDate: '2026-12-01T00:00:00.000Z',
  estimatedMinutes: 90,
  creator: {id: 'u1', displayName: 'Muzammil'},
  owner: {id: 'u2', displayName: 'Aarav Patel'},
  taskList: {id: 'tl-1', name: 'Sprint Backlog'},
  labels: [],
};

describe('Task workflow redesign & user journeys', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBeforeRemoveListeners.length = 0;

    mockLoadViewPrefs.mockResolvedValue({
      layout: 'list',
      group: 'due',
      sort: 'due_asc',
      tab: 'all',
      filters: {statuses: [], priorities: [], assignee: null, project: null, due: null, completion: null},
    });
    mockFetchVoiceCapabilities.mockResolvedValue({
      ok: true,
      status: 200,
      data: {cloudAvailable: true, deviceFallback: true, languages: ['auto', 'en']},
    });
    mockFetchPickerContext.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        eligibleMembers: [{userId: 'u2', user: {id: 'u2', displayName: 'Aarav Patel'}}],
        projects: [{id: 'proj-1', name: 'Core Platform'}],
        statuses: [
          {id: 'st-open', name: 'In Progress', category: 'ACTIVE', sortOrder: 1},
          {id: 'st-done', name: 'Done', category: 'COMPLETED', sortOrder: 2},
        ],
        labels: [],
        taskLists: [{id: 'tl-1', name: 'Sprint Backlog', projectId: 'proj-1'}],
      },
    });
    mockFetchCreateContext.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        workspaceTimezone: 'Asia/Kolkata',
        projects: [{id: 'proj-1', name: 'Core Platform', color: null, defaultTaskListId: 'tl-1'}],
        taskLists: [{id: 'tl-1', name: 'Sprint Backlog', projectId: 'proj-1'}],
        statuses: [{id: 'st-open', name: 'To Do', isDefault: true, color: null}],
        eligibleMembers: [{userId: 'u2', user: {id: 'u2', displayName: 'Aarav Patel'}}],
        labels: [],
      },
    });
  });

  it('renders TaskRowItem with overdue explicit label, priority icon a11y, checklist progress, and distinct selection mode', () => {
    const onSelect = jest.fn();
    const ui = render(
      withProviders(
        <View>
          <TaskRowItem task={sampleTaskRow} onPress={jest.fn()} onToggleDone={jest.fn()} />
          <TaskRowItem
            task={{...sampleTaskRow, id: 'task-2', title: 'Minimal open item', priority: 'NONE', dueDate: null, checklists: undefined, project: null, assignments: [], _count: undefined}}
            selection={{active: true, selected: true, onToggle: onSelect, onStart: jest.fn()}}
            onPress={jest.fn()}
          />
        </View>,
      ),
    );

    expect(ui.getByLabelText('High priority')).toBeTruthy();
    expect(ui.getByText(/Overdue · /)).toBeTruthy();
    expect(ui.getByLabelText('1 of 2 checklist items')).toBeTruthy();
    expect(ui.getByText('Core Platform')).toBeTruthy();
    expect(ui.getByText('Aarav')).toBeTruthy();
    expect(ui.getByText('Minimal open item')).toBeTruthy();

    const selectControl = ui.getByRole('checkbox', {name: /Minimal open item/});
    expect(selectControl.props.accessibilityState).toEqual({checked: true});
    fireEvent.press(selectControl);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('renders BoardView cards with title, checklist progress bar label, assignee, explicit due date, and Move button', async () => {
    const onMove = jest.fn();
    const ui = render(
      withProviders(
        <BoardView
          scope={makeScope()}
          projectId={null}
          list={{
            status: 'ready',
            items: [sampleTaskRow],
            error: null,
            refreshing: false,
            stale: false,
            syncedAt: null,
            refresh: jest.fn(),
            loadMore: jest.fn(),
            hasMore: false,
            loadingMore: false,
            summary: null,
          } as never}
          actions={{canUpdate: true, statusOverride: {}, completing: {}, error: null, clearError: jest.fn(), complete: jest.fn(), reopen: jest.fn(), archive: jest.fn(), trash: jest.fn(), changeStatus: jest.fn(), changePriority: jest.fn(), assignToMe: jest.fn(), reschedule: jest.fn()} as never}
          onOpen={jest.fn()}
          onMove={onMove}
        />,
      ),
    );

    await waitFor(() => expect(ui.getByText('In Progress')).toBeTruthy());
    expect(ui.getByText('1/2')).toBeTruthy();
    expect(ui.getByText(/Overdue · /)).toBeTruthy();
    expect(ui.getByText('Aarav')).toBeTruthy();
    fireEvent.press(ui.getByLabelText(`Move ${sampleTaskRow.title}`));
    expect(onMove).toHaveBeenCalledWith(sampleTaskRow);
  });

  it('exposes Saved views and Selection mode directly on TasksHomeScreen', async () => {
    mockQueryTaskPage.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        data: [sampleTaskRow],
        meta: {total: 1, hasMore: false, statusCounts: {COMPLETED: 0, OVERDUE: 1}},
      },
    });

    const ui = render(withProviders(<TasksHomeScreen />));

    await waitFor(() => expect(ui.getByText(sampleTaskRow.title)).toBeTruthy());

    fireEvent.press(ui.getByLabelText('Saved views'));
    expect(mockNavigate).toHaveBeenCalledWith('SavedViews');

    fireEvent.press(ui.getByLabelText('Select several tasks'));
    expect(ui.getByText('Selection mode · Tap rows to select')).toBeTruthy();
  });

  it('emphasizes the next dated item on MyWorkScreen', async () => {
    mockLoadMyWork.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        totalCount: 2,
        workspaces: [{id: 'ws_1', name: 'Acme Engineering'}],
        items: [
          {
            id: 't-later',
            title: 'Quarterly roadmap cleanup',
            dueDate: '2099-12-20T00:00:00.000Z',
            priority: 'MEDIUM',
            workspace: {id: 'ws_1', name: 'Acme Engineering'},
            project: null,
            status: {id: 's1', name: 'Open', category: 'ACTIVE'},
          },
          {
            id: 't-next',
            title: 'Submit compliance attestation',
            dueDate: '2020-02-01T00:00:00.000Z',
            priority: 'URGENT',
            workspace: {id: 'ws_1', name: 'Acme Engineering'},
            project: {id: 'p1', name: 'Security'},
            status: {id: 's1', name: 'Open', category: 'ACTIVE'},
          },
        ],
      },
    });

    const ui = render(withProviders(<MyWorkScreen />));

    await waitFor(() => expect(ui.getByText('Next dated')).toBeTruthy());
    expect(ui.getByLabelText(/Next dated task: Submit compliance attestation/)).toBeTruthy();
    expect(ui.getAllByText('Submit compliance attestation').length).toBeGreaterThanOrEqual(1);
  });

  it('leads TaskDetailScreen with title, project, status & deadline, hides secondary metadata in disclosure, and anchors Complete task', async () => {
    mockFetchTaskDetail.mockResolvedValue({ok: true, status: 200, data: sampleTaskDetail});

    const ui = render(
      withProviders(
        <TaskDetailScreen
          route={{key: 'TaskDetail', name: 'TaskDetail', params: {taskId: 'task-1', workspaceId: 'ws_1'}} as never}
          navigation={{setOptions: mockSetOptions, navigate: mockNavigate, goBack: jest.fn()} as never}
        />,
      ),
    );

    await waitFor(() => expect(ui.getByText(sampleTaskDetail.title)).toBeTruthy());
    expect(ui.getByText('Core Platform')).toBeTruthy();
    expect(ui.getByLabelText('Status: In Progress')).toBeTruthy();
    expect(ui.getByLabelText(/Due date: Overdue · /)).toBeTruthy();
    expect(ui.getByText('Details')).toBeTruthy();
    expect(ui.getByText('Comments')).toBeTruthy();
    expect(ui.getByText('Files')).toBeTruthy();
    expect(ui.getByText('Activity')).toBeTruthy();
    expect(ui.getByLabelText('Complete task')).toBeTruthy();

    expect(ui.queryByText('Sprint Backlog')).toBeNull();
    fireEvent.press(ui.getByText('More details'));
    expect(ui.getByText('Sprint Backlog')).toBeTruthy();
    expect(ui.getByText('90 min')).toBeTruthy();
  });

  it('Journey 1: creates a manual task and preserves draft across early back-dismiss and reopen', async () => {
    let savedDeviceDraft: Record<string, unknown> | null = null;
    mockSaveDraft.mockImplementation(async (_scope: unknown, d: Record<string, unknown> | null) => {
      savedDeviceDraft = d;
    });
    mockLoadDraft.mockImplementation(async () => savedDeviceDraft);
    mockCreateUnifiedTask.mockResolvedValue({
      stillCurrent: true,
      result: {ok: true, status: 201, data: {primaryTask: {id: 'task-created-1'}}},
    });

    const onClose = jest.fn();
    const onCreated = jest.fn();

    const first = render(
      withProviders(<CreateTaskSheet scope={makeScope()} visible onClose={onClose} onCreated={onCreated} />),
    );

    await waitFor(() => expect(first.getByLabelText('Task title')).toBeTruthy());
    fireEvent.changeText(first.getByLabelText('Task title'), 'Prepare Q4 sprint retrospective');
    fireEvent.press(first.getByText('More options'));
    expect(first.getByText(/Templates|Template/)).toBeTruthy();

    fireEvent.press(first.getByLabelText('Cancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockSaveDraft).toHaveBeenCalled();
    expect(mockSaveTaskDraft).toHaveBeenCalled();

    const reopened = render(
      withProviders(<CreateTaskSheet scope={makeScope()} visible onClose={jest.fn()} onCreated={onCreated} />),
    );

    await waitFor(() => expect(reopened.getByDisplayValue('Prepare Q4 sprint retrospective')).toBeTruthy());

    const createBtn = reopened.getAllByLabelText('Create task')[0];
    expect(createBtn).toBeTruthy();
    await act(async () => {
      if (createBtn != null) {
        fireEvent.press(createBtn);
      }
    });

    await waitFor(() => expect(mockCreateUnifiedTask).toHaveBeenCalledTimes(1));
    expect(mockCreateUnifiedTask.mock.calls[0][1].title).toBe('Prepare Q4 sprint retrospective');
    expect(onCreated).toHaveBeenCalledWith('task-created-1');
  });

  it('Journey 2: captures voice note (record/pause/stop), retries failed transcription, edits AI draft, retries failed save, and guards back navigation', async () => {
    mockFetchAiTaskContext.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        available: true,
        timezone: 'Asia/Kolkata',
        defaultDueTime: '18:00',
        limits: {maxInputChars: 2000, maxAudioBytes: 10_000_000, maxAudioSeconds: 300},
        capabilities: {canAssign: true},
        projects: [{id: 'proj-1', name: 'Core Platform'}],
        members: [{id: 'u2', name: 'Aarav Patel'}],
      },
    });
    mockStartRec.mockResolvedValue(undefined);
    mockPauseRec.mockResolvedValue(undefined);
    mockResumeRec.mockResolvedValue(undefined);
    mockStopRec.mockResolvedValue({
      uri: 'file:///tmp/note.m4a',
      fileName: 'note.m4a',
      mimeType: 'audio/m4a',
      sizeBytes: 4096,
      durationSeconds: 12,
    });
    mockTranscribeRecordedAudio
      .mockResolvedValueOnce({ok: false, error: 'Whisper timeout'})
      .mockResolvedValueOnce({ok: true, result: {text: 'Review mobile deployment checklist with Aarav'}});
    mockGenerateAiTaskDrafts.mockResolvedValue({
      stillCurrent: true,
      result: {
        ok: true,
        status: 200,
        data: {
          warnings: [],
          drafts: [
            {
              ref: 'T1',
              title: 'Review mobile deployment checklist',
              description: 'Walk through release checklist with Aarav',
              priority: 'HIGH',
              dueDate: '2026-12-12',
              dueTime: null,
              projectId: 'proj-1',
              assigneeIds: ['u2'],
              checklist: ['Check Android APK'],
              subtasks: [],
              warnings: [],
            },
          ],
        },
      },
    });
    mockCreateAiTasks
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: true,
          status: 200,
          data: {
            createdCount: 0,
            created: [],
            failed: [{ref: 'T1', message: 'Temporary database lock'}],
          },
        },
      })
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: true,
          status: 200,
          data: {
            createdCount: 1,
            created: [{ref: 'T1', taskId: 'ai-task-1', title: 'Review mobile deployment checklist updated'}],
            failed: [],
          },
        },
      });

    const ui = render(
      withProviders(
        <AiTaskCreatorScreen
          route={{key: 'AiTaskCreator', name: 'AiTaskCreator', params: {}} as never}
          navigation={{navigate: mockNavigate, dispatch: mockDispatch, goBack: jest.fn(), addListener: jest.fn((ev: string, cb: (e: {preventDefault: () => void; data?: {action?: unknown}}) => void) => {
            if (ev === 'beforeRemove') {
              mockBeforeRemoveListeners.push(cb);
            }
            return () => undefined;
          })} as never}
        />,
      ),
    );

    await waitFor(() => expect(ui.getByText('Record voice')).toBeTruthy());

    await act(async () => {
      fireEvent.press(ui.getByText('Record voice'));
    });
    expect(ui.getByText('Recording')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByText('Pause'));
    });
    expect(ui.getByText('Paused')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByText('Resume'));
    });
    await act(async () => {
      fireEvent.press(ui.getByText('Stop'));
    });
    expect(ui.getByText('Transcribe')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByText('Transcribe'));
    });
    expect(ui.getByText('Whisper timeout')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByText('Retry'));
    });

    await waitFor(() => expect(ui.getByDisplayValue('Review mobile deployment checklist with Aarav')).toBeTruthy());
    expect(ui.getByText('Voice transcript ready')).toBeTruthy();

    // Test back-navigation draft protection before generating/saving
    const preventDefault = jest.fn();
    act(() => {
      mockBeforeRemoveListeners[mockBeforeRemoveListeners.length - 1]?.({preventDefault, data: {action: {type: 'POP'}}});
    });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(ui.getByText('Save draft before leaving?')).toBeTruthy();
    fireEvent.press(ui.getByText('Keep editing'));

    await act(async () => {
      fireEvent.press(ui.getByText('Generate task drafts'));
    });

    await waitFor(() => expect(ui.getByDisplayValue('Review mobile deployment checklist')).toBeTruthy());
    fireEvent.changeText(ui.getByDisplayValue('Review mobile deployment checklist'), 'Review mobile deployment checklist updated');

    await act(async () => {
      fireEvent.press(ui.getByText('Confirm & create 1 task'));
    });

    await waitFor(() => expect(ui.getByText('Failed')).toBeTruthy());
    expect(ui.getByText('Temporary database lock')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByText('Retry'));
    });

    await waitFor(() => expect(ui.getByText('Saved')).toBeTruthy());
    fireEvent.press(ui.getByText('Open task'));
    expect(mockNavigate).toHaveBeenCalledWith('TaskDetail', {taskId: 'ai-task-1', workspaceId: 'ws_1'});
  });

  describe('Premium UI phase 2: AI inside the New task sheet', () => {
    const fullDraft = (over: Record<string, unknown> = {}) => ({
      ref: 'T1',
      title: 'Review mobile deployment checklist',
      description: 'Walk through the release checklist',
      objectives: [],
      deliverables: [],
      acceptanceCriteria: ['APK installs'],
      assigneeIds: ['u2'],
      projectId: 'proj-1',
      departmentId: null,
      priority: 'HIGH',
      taskType: 'TASK',
      startDate: null,
      dueDate: '2026-12-12',
      dueTime: '10:30',
      estimatedMinutes: 45,
      labelIds: [],
      newTags: [],
      checklist: ['Check Android APK', 'Check iOS build'],
      subtasks: [],
      dependsOn: [],
      recurrence: null,
      customFieldValues: [],
      proof: {photo: true, beforeAfter: false, location: false, signature: false, note: false, approval: false},
      warnings: [],
      ...over,
    });
    const aiCtx = (available = true) => ({
      ok: true,
      status: 200,
      data: {
        available,
        reason: available ? null : 'AI is off for this workspace.',
        timezone: 'Asia/Kolkata',
        defaultDueTime: '18:00',
        limits: {maxTasks: 10, maxInputChars: 2000, maxAudioBytes: 10_000_000, maxAudioSeconds: 300},
        capabilities: {canAssign: true, canCreateLabels: false},
        projects: [{id: 'proj-1', name: 'Core Platform'}],
        members: [{id: 'u2', name: 'Aarav Patel'}],
      },
    });
    const drafts = (list: unknown[]) => ({stillCurrent: true, result: {ok: true, status: 200, data: {warnings: [], drafts: list, meta: {requestId: 'req-1'}}}});

    it('fills the same form from one draft, carries every field it can hold, and creates through the normal endpoint', async () => {
      mockFetchAiTaskContext.mockResolvedValue(aiCtx());
      mockGenerateAiTaskDrafts.mockResolvedValue(drafts([fullDraft()]));
      mockCreateUnifiedTask.mockResolvedValue({stillCurrent: true, result: {ok: true, status: 201, data: {primaryTask: {id: 'task-ai-1'}}}});
      const onCreated = jest.fn();
      const onReview = jest.fn();
      const scope = makeScope({workspaceId: 'ws_fill'});
      const ui = render(withProviders(<CreateTaskSheet scope={scope} visible onClose={jest.fn()} onCreated={onCreated} onReviewAiDrafts={onReview} />, scope));

      await waitFor(() => expect(ui.getByText('Fill with AI')).toBeTruthy());
      expect(ui.queryByLabelText('Task creation mode')).toBeNull();
      fireEvent.changeText(ui.getByLabelText('Task title'), 'ask aarav to review the deployment checklist tomorrow 10:30, photo proof');
      await act(async () => {
        fireEvent.press(ui.getByText('Fill with AI'));
      });

      await waitFor(() => expect(ui.getByDisplayValue('Review mobile deployment checklist')).toBeTruthy());
      expect(onReview).not.toHaveBeenCalled();
      expect(mockGenerateAiTaskDrafts.mock.calls[0][1].instruction).toBe('ask aarav to review the deployment checklist tomorrow 10:30, photo proof');
      expect(ui.getByText(/AI filled title, description, priority, project and 5 more/)).toBeTruthy();

      const createBtn = ui.getAllByLabelText('Create task')[0];
      await act(async () => {
        if (createBtn != null) {
          fireEvent.press(createBtn);
        }
      });
      await waitFor(() => expect(mockCreateUnifiedTask).toHaveBeenCalledTimes(1));
      const body = mockCreateUnifiedTask.mock.calls[0][1];
      expect(body.title).toBe('Review mobile deployment checklist');
      expect(body.description).toContain('- [ ] APK installs');
      expect(body.priority).toBe('HIGH');
      expect(body.projectId).toBe('proj-1');
      expect(body.assigneeIds).toEqual(['u2']);
      expect(body.dueDate).toBe('2026-12-12T10:30:00');
      expect(body.isAllDay).toBe(false);
      expect(body.dueTimezone).toBe('Asia/Kolkata');
      expect(body.estimatedMinutes).toBe(45);
      expect(body.completionProofTypes).toEqual(['PHOTO']);
      expect(JSON.stringify(body)).toContain('Check iOS build');
      expect(onCreated).toHaveBeenCalledWith('task-ai-1');
    });

    it('hands several drafts to the review screen instead of dropping all but the first', async () => {
      mockFetchAiTaskContext.mockResolvedValue(aiCtx());
      mockGenerateAiTaskDrafts.mockResolvedValue(drafts([fullDraft(), fullDraft({ref: 'T2', title: 'Ship the build'})]));
      const onReview = jest.fn();
      const scope = makeScope({workspaceId: 'ws_multi'});
      const ui = render(withProviders(<CreateTaskSheet scope={scope} visible onClose={jest.fn()} onCreated={jest.fn()} onReviewAiDrafts={onReview} />, scope));
      await waitFor(() => expect(ui.getByText('Fill with AI')).toBeTruthy());
      fireEvent.changeText(ui.getByLabelText('Task title'), 'review checklist and ship the build');
      await act(async () => {
        fireEvent.press(ui.getByText('Fill with AI'));
      });
      await waitFor(() => expect(onReview).toHaveBeenCalledTimes(1));
      const prefill = onReview.mock.calls[0][0];
      expect(prefill.drafts).toHaveLength(2);
      expect(prefill.aiRequestId).toBe('req-1');
      expect(mockCreateUnifiedTask).not.toHaveBeenCalled();
    });

    it('a draft with details the phone form cannot hold also goes to review, so nothing is lost', async () => {
      mockFetchAiTaskContext.mockResolvedValue(aiCtx());
      mockGenerateAiTaskDrafts.mockResolvedValue(drafts([fullDraft({departmentId: 'dept-1', proof: {photo: false, beforeAfter: false, location: true, signature: true, note: false, approval: false}})]));
      const onReview = jest.fn();
      const scope = makeScope({workspaceId: 'ws_lossy'});
      const ui = render(withProviders(<CreateTaskSheet scope={scope} visible onClose={jest.fn()} onCreated={jest.fn()} onReviewAiDrafts={onReview} />, scope));
      await waitFor(() => expect(ui.getByText('Fill with AI')).toBeTruthy());
      fireEvent.changeText(ui.getByLabelText('Task title'), 'site visit with customer signature');
      await act(async () => {
        fireEvent.press(ui.getByText('Fill with AI'));
      });
      await waitFor(() => expect(onReview).toHaveBeenCalledTimes(1));
      expect(onReview.mock.calls[0][0].drafts[0].proof.signature).toBe(true);
    });

    it('undo puts back what the person had typed', async () => {
      mockFetchAiTaskContext.mockResolvedValue(aiCtx());
      mockGenerateAiTaskDrafts.mockResolvedValue(drafts([fullDraft()]));
      const scope = makeScope({workspaceId: 'ws_undo'});
      const ui = render(withProviders(<CreateTaskSheet scope={scope} visible onClose={jest.fn()} onCreated={jest.fn()} onReviewAiDrafts={jest.fn()} />, scope));
      await waitFor(() => expect(ui.getByText('Fill with AI')).toBeTruthy());
      fireEvent.changeText(ui.getByLabelText('Task title'), 'my own words');
      await act(async () => {
        fireEvent.press(ui.getByText('Fill with AI'));
      });
      await waitFor(() => expect(ui.getByText('Undo AI fill')).toBeTruthy());
      fireEvent.press(ui.getByText('Undo AI fill'));
      expect(ui.getByDisplayValue('my own words')).toBeTruthy();
      expect(ui.queryByText('Undo AI fill')).toBeNull();
    });

    it('shows no AI controls when AI is not available: the sheet is simply manual', async () => {
      mockFetchAiTaskContext.mockResolvedValue(aiCtx(false));
      const scope = makeScope({workspaceId: 'ws_noai'});
      const ui = render(withProviders(<CreateTaskSheet scope={scope} visible onClose={jest.fn()} onCreated={jest.fn()} />, scope));
      await waitFor(() => expect(mockFetchAiTaskContext).toHaveBeenCalled());
      await waitFor(() => expect(ui.getByLabelText('Task title')).toBeTruthy());
      expect(ui.queryByText('Fill with AI')).toBeNull();
      expect(ui.queryByText('Speak')).toBeNull();
    });
  });

  it('Journey 3: resolves HTTP 409 edit conflict in EditTaskSheet by reapplying edits and saving', async () => {
    const freshTask: TaskDetail = {
      ...sampleTaskDetail,
      version: 4,
      description: 'Updated description from teammate',
      estimatedMinutes: 120,
    };

    mockPatchTask
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {
          ok: false,
          status: 409,
          problem: {
            title: 'Conflict',
            status: 409,
            detail: 'Task version conflict',
            code: 'TASK_VERSION_CONFLICT',
          },
        },
      })
      .mockResolvedValueOnce({
        stillCurrent: true,
        result: {ok: true, status: 200, data: {...freshTask, title: 'Offline-safe edited title', version: 5}},
      });

    mockFetchTaskDetail.mockResolvedValue({ok: true, status: 200, data: freshTask});

    const onSaved = jest.fn();
    const ui = render(
      withProviders(
        <EditTaskSheet
          scope={makeScope()}
          task={sampleTaskDetail}
          visible
          onClose={jest.fn()}
          onSaved={onSaved}
        />,
      ),
    );

    fireEvent.changeText(ui.getByLabelText('Title'), 'Offline-safe edited title');
    await act(async () => {
      fireEvent.press(ui.getByLabelText('Save changes'));
    });

    await waitFor(() => expect(ui.getByText('This task changed while you were editing')).toBeTruthy());
    expect(ui.getByText(/Someone else changed: Description, Estimate/)).toBeTruthy();
    expect(ui.getByText(/You changed: Title/)).toBeTruthy();

    fireEvent.press(ui.getByText('Reapply my changes'));
    expect(ui.getByDisplayValue('Offline-safe edited title')).toBeTruthy();
    expect(ui.getByDisplayValue('Updated description from teammate')).toBeTruthy();
    expect(ui.getByText('Your changes are applied to the latest version. Review them and save again.')).toBeTruthy();

    await act(async () => {
      fireEvent.press(ui.getByLabelText('Save changes'));
    });

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mockPatchTask).toHaveBeenCalledTimes(2);
    expect(mockPatchTask.mock.calls[1][2]).toMatchObject({
      title: 'Offline-safe edited title',
    });
    expect(mockPatchTask.mock.calls[1][3]).toBe(4);
  });
});
