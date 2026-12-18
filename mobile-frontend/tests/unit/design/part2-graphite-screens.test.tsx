import {act, cleanup, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import * as RN from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {DateField, TimeField} from '../../../src/components/DateField';
import {ActionSheetModal, ChipGroup, FlatSection, Notice, ToggleRow} from '../../../src/components/Notice';
import {Button} from '../../../src/design/components/Button';
import {CompletionCircle} from '../../../src/design/components/CompletionCircle';
import {Segmented} from '../../../src/design/components/Segmented';
import {setThemePreference, useTheme} from '../../../src/design/theme';
import {graphiteTokens} from '../../../src/design/tokens';
import {AiAssistantScreen} from '../../../src/features/ai/screens/AiAssistantScreen';
import {ApprovalsInboxScreen} from '../../../src/features/approvals/screens/ApprovalsInboxScreen';
import {TodayAttendanceCard} from '../../../src/features/attendance/components/TodayAttendanceCard';
import type {TodayAttendance} from '../../../src/features/attendance/useTodayAttendance';
import {OtpInput} from '../../../src/features/auth/components/OtpInput';
import {PhoneInput} from '../../../src/features/auth/components/PhoneInput';
import {MethodPickerScreen} from '../../../src/features/auth/screens/MethodPickerScreen';
import {MfaScreen} from '../../../src/features/auth/screens/MfaScreen';
import {BillingScreen} from '../../../src/features/billing/BillingScreen';
import {HrmsAnalyticsScreen} from '../../../src/features/hrms/screens/HrmsAnalyticsScreen';
import {HrmsDirectoryScreen} from '../../../src/features/hrms/screens/HrmsDirectoryScreen';
import {IdeasHomeScreen} from '../../../src/features/ideas/screens/IdeasHomeScreen';
import {ProjectsHomeScreen} from '../../../src/features/projects/screens/ProjectsHomeScreen';
import {ScopeContext, type ConfirmedScope} from '../../../src/features/workspaces';

const mockNavigate = jest.fn();
const mockSetOptions = jest.fn();

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {configure: jest.fn(), signIn: jest.fn(), signOut: jest.fn().mockResolvedValue(undefined)},
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({navigate: mockNavigate, setOptions: mockSetOptions, goBack: jest.fn()}),
  useFocusEffect: () => undefined,
}));

jest.mock('../../../src/infrastructure/haptics/hapticsAdapter', () => ({
  triggerHaptic: jest.fn(),
}));

jest.mock('../../../src/infrastructure/offline/useConnectivity', () => ({
  useIsOnline: () => true,
}));

jest.mock('../../../src/infrastructure/offline', () => ({
  outboxQueue: {
    ensureLoaded: jest.fn().mockResolvedValue(undefined),
    list: jest.fn().mockResolvedValue([]),
    subscribe: jest.fn(() => () => undefined),
  },
  readScopedCache: jest.fn().mockResolvedValue(null),
  writeScopedCache: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../src/infrastructure/realtime', () => ({
  realtimeClient: {sendPresence: jest.fn()},
  useRealtimeEventSubscription: jest.fn(),
}));

const mockFetchHrmsDirectory = jest.fn();
const mockFetchHrmsAnalytics = jest.fn();
const mockFetchHrmsUtilization = jest.fn();
jest.mock('../../../src/features/hrms/api', () => {
  const actual = jest.requireActual('../../../src/features/hrms/api');
  return {
    ...actual,
    fetchHrmsDirectory: (...args: unknown[]) => mockFetchHrmsDirectory(...args),
    fetchHrmsAnalyticsDashboard: (...args: unknown[]) => mockFetchHrmsAnalytics(...args),
    fetchHrmsAttendanceUtilization: (...args: unknown[]) => mockFetchHrmsUtilization(...args),
  };
});

const mockUseAuthFlow = jest.fn();
jest.mock('../../../src/features/auth/hooks/useAuthFlow', () => ({
  useAuthFlow: () => mockUseAuthFlow(),
}));

jest.mock('../../../src/features/ideas/services/ideaDraftStore', () => ({
  loadIdeaDrafts: jest.fn().mockResolvedValue([]),
  saveIdeaDraft: jest.fn().mockResolvedValue(undefined),
  deleteIdeaDraft: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../../src/features/ideas/bus', () => ({
  useIdeasChanged: jest.fn(),
  notifyIdeasChanged: jest.fn(),
}));

jest.mock('../../../src/features/approvals/bus', () => ({
  useApprovalsChanged: jest.fn(),
  notifyApprovalsChanged: jest.fn(),
}));

jest.mock('../../../src/api/scoped', () => {
  const actual = jest.requireActual('../../../src/api/scoped');
  return {
    ...actual,
    useScopedQuery: (args: {key: ReadonlyArray<unknown>}) => {
      const tag = String(args.key[0] ?? '');
      if (tag === 'projects-summary') {
        return {
          status: 'ready',
          data: {
            totalProjects: 4,
            activeProjects: 2,
            completedProjects: 1,
            overdueProjects: 0,
            onHoldProjects: 1,
            upcomingDeadlines: 2,
          },
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      if (tag === 'projects') {
        return {
          status: 'ready',
          data: [
            {
              id: 'proj_1',
              workspaceId: 'ws_1',
              name: 'Graphite Mobile Upgrade',
              identifierPrefix: 'GMU',
              description: 'Unify design tokens and navigation',
              status: 'ACTIVE',
              priority: 'HIGH',
              progress: 68,
              createdAt: '2026-12-01T09:00:00.000Z',
              updatedAt: '2026-12-10T09:00:00.000Z',
              taskCount: 12,
              completedTaskCount: 8,
              memberCount: 5,
            },
          ],
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      if (tag === 'approvals') {
        return {
          status: 'ready',
          data: {
            metrics: {totalRequests: 3, pendingRequests: 1, awaitingMyApproval: 1, approvedRequests: 2},
          },
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      if (tag === 'ideas') {
        return {
          status: 'ready',
          data: {
            stages: [{id: 'st_1', name: 'Review', position: 0, color: null, isFinal: false}],
            members: [],
            teams: [],
            departments: [],
            projects: [],
          },
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      if (tag === 'billing') {
        const sub = String(args.key[1] ?? '');
        if (sub === 'plan') {
          return {
            status: 'ready',
            data: {
              personal: false,
              permissions: {
                view: true,
                manage: false,
                subscription: true,
                seats: true,
                payments: false,
                invoices: false,
                details: false,
                ai: false,
              },
              subscription: {
                planName: 'Enterprise',
                status: 'ACTIVE',
                access: 'FULL',
                currentPeriodEnd: '2027-01-10T00:00:00.000Z',
                trialDaysLeft: null,
                graceEndsAt: null,
                cancelAtPeriodEnd: false,
              },
              usage: [{key: 'members', name: 'Seats', used: 14, limit: 25}],
              modules: [{key: 'hrms', name: 'HRMS', included: true, reason: null, group: 'Workforce'}],
              wallets: [],
              invoices: [],
              plans: [],
            },
            error: null,
            refreshing: false,
            refresh: jest.fn(),
          };
        }
        if (sub === 'modular') {
          return {
            status: 'ready',
            data: {
              billingMode: 'MODULAR',
              permissions: {
                view: true,
                manage: false,
                subscription: true,
                seats: true,
                payments: false,
                invoices: false,
                details: false,
                ai: false,
              },
              subscription: {
                status: 'ACTIVE',
                access: 'FULL',
                planName: 'Enterprise',
                billingCycle: 'MONTHLY',
                currentPeriodEnd: '2027-01-10T00:00:00.000Z',
                trialDaysLeft: null,
                graceEndsAt: null,
                cancelAtPeriodEnd: false,
                members: 14,
              },
              items: [
                {
                  code: 'TASK_MANAGEMENT',
                  name: 'Tasks',
                  status: 'ACTIVE',
                  seats: 25,
                  assigned: 14,
                  currency: 'INR',
                  cycleAmountMinor: 49900,
                },
              ],
              orders: [],
              invoices: [],
              receipts: [],
              methods: [],
            },
            error: null,
            refreshing: false,
            refresh: jest.fn(),
          };
        }
        return {
          status: 'ready',
          data: null,
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      if (tag === 'ai') {
        return {
          status: 'ready',
          data: {available: true, enabled: true, quotaRemaining: 42},
          error: null,
          refreshing: false,
          refresh: jest.fn(),
        };
      }
      return {
        status: 'ready',
        data: null,
        error: null,
        refreshing: false,
        refresh: jest.fn(),
      };
    },
    useScopedPagedList: (args: {key: ReadonlyArray<unknown>}) => {
      const tag = String(args.key[0] ?? '');
      if (tag === 'approvals') {
        return {
          status: 'ready',
          items: [
            {
              id: 'appr_1',
              title: 'Approve Q4 Equipment Budget',
              module: 'TASKS',
              status: 'PENDING',
              displayStatus: 'IN_REVIEW',
              checkpoint: 'COMPLETION',
              priority: 'HIGH',
              currentStage: 1,
              totalStages: 2,
              submissionVersion: 1,
              requestedAt: '2026-12-10T08:00:00.000Z',
              requester: {id: 'u_2', displayName: 'Priya Nair', avatarUrl: null},
              project: {id: 'proj_1', name: 'Operations'},
              task: {id: 't_1', taskKey: 'OPS-12', title: 'Approve Q4 Equipment Budget', priority: 'HIGH'},
              currentApprovers: [{id: 'u1', displayName: 'Alex Morgan', avatarUrl: null}],
              currentLevels: [],
              canDecide: true,
              bulkAllowed: false,
            },
          ],
          total: 1,
          error: null,
          refreshing: false,
          loadingMore: false,
          hasMore: false,
          refresh: jest.fn(),
          loadMore: jest.fn(),
        };
      }
      if (tag === 'ideas') {
        return {
          status: 'ready',
          items: [
            {
              id: 'idea_1',
              title: 'Voice check-in summary digest',
              description: 'Compile voice check-in notes into daily shift brief',
              excerpt: 'Compile voice check-in notes into daily shift brief',
              category: 'WORKFLOW',
              priority: 'MEDIUM',
              tags: [],
              visibility: 'WORKSPACE',
              stageId: 'st_1',
              position: 0,
              authorId: 'u_2',
              author: {id: 'u_2', displayName: 'Jordan Lee', avatarUrl: null},
              reviewStatus: 'PENDING',
              conversionMode: 'MANUAL',
              createdAt: '2026-12-10T07:30:00.000Z',
              updatedAt: '2026-12-10T07:30:00.000Z',
              _count: {comments: 1, attachments: 0},
            },
          ],
          total: 1,
          error: null,
          refreshing: false,
          loadingMore: false,
          hasMore: false,
          refresh: jest.fn(),
          loadMore: jest.fn(),
        };
      }
      return {
        status: 'ready',
        items: [],
        total: 0,
        error: null,
        refreshing: false,
        loadingMore: false,
        hasMore: false,
        refresh: jest.fn(),
        loadMore: jest.fn(),
      };
    },
  };
});

function makeScope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'u1',
    workspaceId: 'ws_1',
    workspaceName: 'Intellix Corp',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: true,
    organizationId: 'org_1',
    organizationName: 'Intellix Corp',
    memberType: 'ADMIN',
    roleName: 'Admin',
    grants: new Set([
      'workspace.read',
      'task.read',
      'task.create',
      'project.read',
      'project.create',
      'approval.read',
      'idea.read',
      'idea.create',
      'ai.use',
      'ai.read',
      'ai.tasks.create',
      'billing.view',
      'hrms.view',
      'hrms.directory.view',
      'hrms.analytics.view',
      'attendance.view',
      'attendance.record',
    ]),
    enabledModules: ['tasks', 'projects', 'approvals', 'ideas', 'ai', 'attendance', 'hrms'],
    memberModuleAccess: {tasks: true, projects: true, approvals: true, ideas: true, ai: true, attendance: true, hrms: true},
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'attendance',
    confirmedAt: 0,
    ...over,
  };
}

function makeNav<T>(): T {
  return {
    navigate: mockNavigate,
    setOptions: mockSetOptions,
    goBack: jest.fn(),
    push: jest.fn(),
    addListener: jest.fn(() => () => undefined),
  } as unknown as T;
}

function makeTodayAttendance(): TodayAttendance {
  return {
    status: 'ready',
    state: {
      kind: 'checked-in',
      record: {
        id: 'att_1',
        date: '2026-12-10',
        status: 'PRESENT',
        workMode: 'ON_SITE',
        checkInAt: '2026-12-10T09:00:00.000Z',
        workMinutes: 245,
        expectedMinutes: 480,
        liveState: 'WORKING',
        verificationStatus: 'VERIFIED',
        canCheckOut: true,
        canStartBreak: true,
        canEndBreak: false,
        shift: {id: 'sh_1', name: 'Core Day', code: 'DAY', startTime: '09:00', endTime: '18:00'},
      },
    },
    error: null,
    stale: false,
    syncedAt: Date.now(),
    clockAnchor: {
      serverEpochMs: Date.now(),
      anchorMonotonicMs: 0,
      clockSkewMs: 0,
      hasLargeSkew: false,
    },
    busy: null,
    notice: null,
    queuedOfflineCount: 0,
    authRequiredOfflineCount: 0,
    rejectedOfflineCount: 0,
    conflictCount: 0,
    expiredOfflineCount: 0,
    offlineFailureMessage: null,
    offlinePunches: [],
    syncedReceipts: [],
    onBreak: false,
    optimisticBreakStartedAt: null,
    forceBreakEnded: false,
    pendingPunchAction: null,
    act: jest.fn().mockResolvedValue(undefined),
    toggleBreak: jest.fn().mockResolvedValue(undefined),
    retryOfflinePunch: jest.fn().mockResolvedValue(undefined),
    discardOfflinePunch: jest.fn().mockResolvedValue(undefined),
    syncNow: jest.fn().mockResolvedValue(undefined),
    refresh: jest.fn(),
    clearNotice: jest.fn(),
  };
}

describe('Graphite 2.0 Part 2 enterprise modules, shared primitives & theme/viewport parity', () => {
  beforeEach(() => {
    mockFetchHrmsDirectory.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        items: [
          {
            id: 'emp_1',
            employeeCode: 'EMP-001',
            fullName: 'Aarav Sharma',
            designation: 'Staff Engineer',
            employmentType: 'FULL_TIME',
            status: 'ACTIVE',
            department: {id: 'dept_1', name: 'Engineering'},
          },
        ],
        total: 1,
        page: 1,
        pageSize: 50,
        totalPages: 1,
      },
    });
    mockFetchHrmsAnalytics.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        workforce: {
          activeHeadcount: 42,
          periodHires: 3,
          periodExits: 1,
          netGrowth: 2,
          turnoverRatePct: 2.4,
          retentionRatePct: 97.6,
          avgTenureMonths: 18,
          departmentDistribution: [
            {name: 'Engineering', count: 24},
            {name: 'Design', count: 18},
          ],
        },
      },
    });
    mockFetchHrmsUtilization.mockResolvedValue({ok: true, status: 200, data: null});
    mockUseAuthFlow.mockReturnValue({
      state: {
        phase: 'method-picker',
        providers: [
          {id: 'whatsapp_otp', enabled: true},
          {id: 'email_password', enabled: true},
          {id: 'email_otp', enabled: true},
          {id: 'google', enabled: true},
        ],
        maskedDestination: null,
        otpChannel: null,
        otpExpiresAt: null,
        resendAvailableAt: null,
        currentEmail: null,
        emailMethod: null,
        linkChallengeDisplay: null,
        mfaFactors: ['totp', 'recovery_code'],
        error: null,
        submitting: false,
      },
      actions: {
        loadProviders: jest.fn().mockResolvedValue(undefined),
        selectWhatsApp: jest.fn(),
        selectEmailPassword: jest.fn(),
        selectEmailOtp: jest.fn(),
        goBack: jest.fn(),
        submitPhone: jest.fn().mockResolvedValue(undefined),
        resendOtp: jest.fn().mockResolvedValue(undefined),
        submitOtp: jest.fn().mockResolvedValue(undefined),
        setEmail: jest.fn(),
        submitEmail: jest.fn().mockResolvedValue(undefined),
        goBackToEmailInput: jest.fn(),
        submitEmailPassword: jest.fn().mockResolvedValue(undefined),
        submitEmailForOtp: jest.fn().mockResolvedValue(undefined),
        submitEmailOtp: jest.fn().mockResolvedValue(undefined),
        signInWithGoogle: jest.fn().mockResolvedValue(undefined),
        confirmLink: jest.fn().mockResolvedValue(undefined),
        cancelLink: jest.fn().mockResolvedValue(undefined),
        submitLinkProof: jest.fn().mockResolvedValue(undefined),
        startPhoneGate: jest.fn().mockResolvedValue(undefined),
        submitPhoneGateOtp: jest.fn().mockResolvedValue(undefined),
        submitMfa: jest.fn().mockResolvedValue(undefined),
        reset: jest.fn(),
      },
    });
  });

  afterEach(() => {
    cleanup();
    setThemePreference('system');
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('elevates secondary Button in dark mode vs secondary surface and renders shared Notice primitives', () => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue('dark');
    const safe = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 20, bottom: 20, left: 0, right: 0}};
    const onToggle = jest.fn();
    const onCircle = jest.fn();
    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <Button label="Secondary" variant="secondary" onPress={jest.fn()} />
        <Notice tone="info" text="Saved locally" />
        <FlatSection title="Options">
          <ChipGroup
            label="Filter"
            options={[{value: 'all', label: 'All'}]}
            value="all"
            onChange={jest.fn()}
          />
          <ToggleRow label="Compact mode" value={false} onChange={onToggle} />
        </FlatSection>
        <CompletionCircle done={false} title="Ship Part 2" onPress={onCircle} />
        <DateField label="Target date" value="2026-12-10" onChange={jest.fn()} />
        <TimeField label="Shift start" value="09:00" onChange={jest.fn()} />
        <Segmented
          options={[
            {value: 'a', label: 'A'},
            {value: 'b', label: 'B'},
          ]}
          value="a"
          onChange={jest.fn()}
        />
        <ActionSheetModal title="Confirm details" onClose={jest.fn()} actionLabel="Apply" onAction={jest.fn()}>
          <Notice tone="success" text="Ready" />
        </ActionSheetModal>
      </SafeAreaProvider>,
    );

    expect(JSON.stringify(ui.toJSON())).toContain(graphiteTokens.dark.surfaceElevated);
    expect(ui.getByText('Saved locally')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('Complete: Ship Part 2'));
    expect(onCircle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['light', 320, 720],
    ['light', 390, 844],
    ['dark', 430, 932],
    ['dark', 768, 1024],
  ] as const)('renders Auth responsive controls cleanly in %s mode at %dx%d', (scheme, width, height) => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width, height, scale: 2, fontScale: 1});
    const safe = {frame: {x: 0, y: 0, width, height}, insets: {top: 20, bottom: 20, left: 0, right: 0}};

    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <MethodPickerScreen />
        <PhoneInput
          value={{nationalNumber: '9876543210', e164: '+919876543210', isValid: true, countryCode: 'IN'}}
          onChangeValue={jest.fn()}
        />
        <OtpInput value="123456" onChangeValue={jest.fn()} length={6} />
        <MfaScreen />
      </SafeAreaProvider>,
    );

    expect(ui.getByText('Send WhatsApp code')).toBeTruthy();
    expect(ui.getByLabelText('Sign-in method')).toBeTruthy();
    expect(ui.getByText('Create account')).toBeTruthy();
    expect(ui.getByText('Two-factor verification')).toBeTruthy();
    expect(ui.getByLabelText('Verification method')).toBeTruthy();
    expect(ui.getByDisplayValue('123456')).toBeTruthy();
  });

  it.each([
    ['light', 390, 844],
    ['dark', 768, 1024],
  ] as const)('renders Attendance hero, HRMS Directory & Analytics SVG charts cleanly in %s mode at %dx%d', async (scheme, width, height) => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width, height, scale: 2, fontScale: 1});
    const scope = makeScope();
    const safe = {frame: {x: 0, y: 0, width, height}, insets: {top: 20, bottom: 20, left: 0, right: 0}};

    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <ScopeContext.Provider value={scope}>
          <TodayAttendanceCard scope={scope} today={makeTodayAttendance()} canAct online hero />
          <HrmsDirectoryScreen navigation={makeNav()} route={{} as never} />
          <HrmsAnalyticsScreen />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );

    expect(await ui.findByText('Checked in')).toBeTruthy();
    expect(await ui.findByText('Aarav Sharma', {}, {timeout: 2000})).toBeTruthy();
    expect(await ui.findByText('42', {}, {timeout: 2000})).toBeTruthy();
    fireEvent.press(ui.getByLabelText('More breakdowns, 2 departments'));
    expect(ui.getAllByText('Engineering').length).toBeGreaterThanOrEqual(2);
    ui.unmount();
  });

  it.each([
    ['light', 390, 844],
    ['dark', 768, 1024],
  ] as const)('renders Projects, Approvals, Ideas, AI and Billing cleanly in %s mode at %dx%d', async (scheme, width, height) => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue(scheme);
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({width, height, scale: 2, fontScale: 1});
    const scope = makeScope();
    const safe = {frame: {x: 0, y: 0, width, height}, insets: {top: 20, bottom: 20, left: 0, right: 0}};

    const ui = render(
      <SafeAreaProvider initialMetrics={safe}>
        <ScopeContext.Provider value={scope}>
          <ProjectsHomeScreen navigation={makeNav()} />
          <ApprovalsInboxScreen navigation={makeNav()} route={{} as never} />
          <IdeasHomeScreen navigation={makeNav()} route={{} as never} />
          <AiAssistantScreen navigation={makeNav()} route={{} as never} />
          <BillingScreen />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );
    await act(async () => undefined);

    expect(ui.getByText('Graphite Mobile Upgrade')).toBeTruthy();
    expect(ui.getByText('Approve Q4 Equipment Budget')).toBeTruthy();
    expect(ui.getByText('Voice check-in summary digest')).toBeTruthy();
    expect(ui.getByText('Voice & AI Task Creator')).toBeTruthy();
    expect(ui.getByText('Writing assistant')).toBeTruthy();
    expect(ui.getByText('Enterprise')).toBeTruthy();
    ui.unmount();
  });

  it('overrides OS dark scheme when explicit light (white) theme preference is selected', () => {
    jest.spyOn(RN, 'useColorScheme').mockReturnValue('dark');
    function Probe(): React.JSX.Element {
      const tokens = useTheme();
      return <Button label={tokens.canvas} onPress={() => setThemePreference('dark')} />;
    }
    setThemePreference('light');
    const ui = render(<Probe />);
    expect(ui.getByText('#FFFFFF')).toBeTruthy();
    fireEvent.press(ui.getByText('#FFFFFF'));
    expect(ui.getByText('#111214')).toBeTruthy();
    act(() => {
      setThemePreference('system');
    });
    expect(ui.getByText('#111214')).toBeTruthy();
    ui.unmount();
  });
});
