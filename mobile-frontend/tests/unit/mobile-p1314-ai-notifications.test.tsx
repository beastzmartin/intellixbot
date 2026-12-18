/**
 * Mobile Parts 13 & 14: AI (billing shape fix, Ask about my work, conversation isolation, error mapping)
 * and the notification delivery center / analytics.
 */
import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {AiAskScreen} from '../../src/features/ai/screens/AiAskScreen';
import {aiBillingRows, creditBalanceText, unavailableFeatures} from '../../src/features/ai/services/aiBillingSummary';
import {
  AI_CONVERSATION_PREFIX,
  RETENTION_DAYS,
  deleteConversation,
  loadConversations,
  makeMessage,
  newConversation,
  pruneConversations,
  saveConversation,
  searchConversations,
  type AiConversation,
} from '../../src/features/ai/services/aiConversationStore';
import {aiErrorView} from '../../src/features/ai/services/aiErrors';
import {WorkspaceAiBillingSchema} from '../../src/features/ai/types';
import {deliveryQuery} from '../../src/features/notification-center/api';
import {analyticsTotals, deliveryStatusView, pageSummary} from '../../src/features/notification-center/logic';
import {NotificationDeliveriesScreen} from '../../src/features/notification-center/NotificationDeliveriesScreen';
import {DeliveryDetailSchema, NotificationAnalyticsSchema} from '../../src/features/notification-center/schemas';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';
import {clearAllOfflineCache} from '../../src/infrastructure/offline/cacheStore';
import {resetPersistentStorageAdapter, setPersistentStorageAdapter, type PersistentStorageAdapter} from '../../src/infrastructure/offline/storageAdapter';

const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {...actual, scopedRead: (...a: unknown[]) => mockScopedRead(...a), scopedWrite: (...a: unknown[]) => mockScopedWrite(...a)};
});
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn()})}));
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

function scope(grants: string[], workspaceId = 'ws_a', accountId = 'u1'): ConfirmedScope {
  return {
    epoch: 1,
    accountId,
    workspaceId,
    workspaceName: 'Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Org',
    memberType: 'MEMBER',
    roleName: 'Admin',
    grants: new Set(['workspace.read', ...grants]),
    enabledModules: ['tasks', 'ai'],
    memberModuleAccess: null,
    activeModule: 'tasks',
    confirmedAt: 0,
  };
}

function memoryStorage(): PersistentStorageAdapter & {map: Map<string, string>} {
  const map = new Map<string, string>();
  return {
    map,
    getItem: async k => map.get(k) ?? null,
    setItem: async (k, v) => void map.set(k, v),
    removeItem: async k => void map.delete(k),
    getAllKeys: async () => [...map.keys()],
    multiRemove: async keys => keys.forEach(k => map.delete(k)),
  };
}

const ok = <T,>(data: T) => ({ok: true, status: 200, data});

describe('Part 13 — AI billing (confirmed defect: schema did not match the server)', () => {
  const SERVER = {
    rights: {canRead: true},
    plan: {code: 'pro', name: 'Pro'},
    billing: {mode: 'INCLUDED', modeLabel: 'Included in plan', unlimited: false, monthlyIncludedUsd: 5},
    credits: {balanceUsd: 3.5, balanceInr: 290.5, includedUsd: 5, trialUsd: 0, purchasedUsd: 0, lowBalanceUsd: 1},
    thisMonth: {requests: 42, succeeded: 40, failed: 2, inputTokens: 12000, outputTokens: 3400, audioMinutes: 3, chargedUsd: 1.5, chargedInr: 124.5},
    limits: [{id: 'l1', name: 'Daily requests', metric: 'REQUESTS', period: 'DAY', enforcement: 'BLOCK', limit: 100, used: 100, remaining: 0, percent: 100, resetsAt: '2026-12-19T00:00:00Z'}],
    requestsRemaining: 0,
    voice: {usedMinutes: 3, remainingMinutes: 27},
    nextResetAt: '2026-12-19T00:00:00Z',
    features: [{key: 'tasks', label: 'AI Task Creator', features: [{key: 'tasks.ai_voice', label: 'Voice notes for tasks', available: false, reason: 'Not included in your plan.'}]}],
    usdInrRate: 83,
    credentialGovernance: {secret: 'x'},
  };

  it('parses the real nested response and shows real figures instead of dashes', () => {
    const b = WorkspaceAiBillingSchema.parse(SERVER);
    expect(creditBalanceText(b)).toBe('₹290.50');
    const rows = Object.fromEntries(aiBillingRows(b).map(r => [r.label, r.value]));
    expect(rows.Plan).toBe('Pro');
    expect(rows.Billing).toBe('Included in plan');
    expect(rows['Requests this month']).toBe('42 (2 failed)');
    expect(rows['Voice minutes left']).toBe('27');
    expect(rows['Requests left']).toBe('0');
    expect(unavailableFeatures(b)).toEqual([{label: 'Voice notes for tasks', reason: 'Not included in your plan.'}]);
    expect((b as Record<string, unknown>).credentialGovernance).toBeUndefined();
  });

  it('leaves out figures the server did not send rather than inventing zeros', () => {
    const rows = aiBillingRows(WorkspaceAiBillingSchema.parse({credits: {balanceUsd: null, balanceInr: null}}));
    expect(rows).toEqual([]);
  });
});

describe('Part 13 — AI error messages', () => {
  it('maps balance, limit and availability codes, keeping the server detail for limits', () => {
    expect(aiErrorView({code: 'AI_CREDITS_EXHAUSTED', status: 402}).kind).toBe('balance');
    expect(aiErrorView({code: 'AI_DAILY_LIMIT_REACHED', status: 429, detail: 'Daily limit of 100 reached.'}).message).toBe('Daily limit of 100 reached.');
    expect(aiErrorView({code: 'AI_DISABLED', status: 403}).retryable).toBe(false);
  });

  it('only marks transient failures as retryable (no loops on chargeable requests)', () => {
    expect(aiErrorView({code: 'AI_PROVIDER_UNAVAILABLE', status: 503}).retryable).toBe(true);
    expect(aiErrorView({code: 'AI_QUOTA_EXCEEDED', status: 429}).retryable).toBe(false);
    expect(aiErrorView({code: 'AI_INPUT_TOO_LARGE', status: 400}).retryable).toBe(false);
  });
});

describe('Part 13 — conversation history isolation and retention (A4/A20)', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
    setPersistentStorageAdapter(storage);
  });
  afterAll(() => resetPersistentStorageAdapter());

  it('never shows another workspace or account’s conversations', async () => {
    const a = scope(['ai.use'], 'ws_a');
    const b = scope(['ai.use'], 'ws_b');
    const other = scope(['ai.use'], 'ws_a', 'u2');
    const c = {...newConversation(a, 'What is due today?'), messages: [makeMessage('user', 'What is due today?')]};
    await saveConversation(a, c);
    expect((await loadConversations(a)).map(x => x.id)).toEqual([c.id]);
    expect(await loadConversations(b)).toEqual([]);
    expect(await loadConversations(other)).toEqual([]);
    // A conversation from workspace A is refused when saved under workspace B.
    await saveConversation(b, c);
    expect(await loadConversations(b)).toEqual([]);
  });

  it('drops expired conversations and rows from another identity', () => {
    const s = scope(['ai.use']);
    const now = Date.parse('2026-12-18T00:00:00Z');
    const fresh: AiConversation = {...newConversation(s, 'a'), updatedAt: '2026-12-17T00:00:00Z'};
    const old: AiConversation = {...newConversation(s, 'b'), updatedAt: new Date(now - (RETENTION_DAYS + 1) * 86_400_000).toISOString()};
    const foreign: AiConversation = {...newConversation(s, 'c'), workspaceId: 'ws_other'};
    expect(pruneConversations([fresh, old, foreign], s, now).map(c => c.id)).toEqual([fresh.id]);
  });

  it('searches titles and message text, and deletes', async () => {
    const s = scope(['ai.use']);
    const c = {...newConversation(s, 'Weekly status'), messages: [makeMessage('assistant', 'You closed 4 tasks.')]};
    await saveConversation(s, c);
    const list = await loadConversations(s);
    expect(searchConversations(list, 'closed')).toHaveLength(1);
    expect(searchConversations(list, 'payroll')).toHaveLength(0);
    await deleteConversation(s, c.id);
    expect(await loadConversations(s)).toEqual([]);
  });

  it('is wiped with the other per-account caches on sign-out', async () => {
    const s = scope(['ai.use']);
    await saveConversation(s, newConversation(s, 'x'));
    expect([...storage.map.keys()].some(k => k.startsWith(AI_CONVERSATION_PREFIX))).toBe(true);
    await clearAllOfflineCache();
    expect([...storage.map.keys()].some(k => k.startsWith(AI_CONVERSATION_PREFIX))).toBe(false);
  });
});

describe('Part 13 — Ask screen', () => {
  beforeEach(() => {
    setPersistentStorageAdapter(memoryStorage());
    mockScopedRead.mockReset();
    mockScopedWrite.mockReset();
  });
  afterAll(() => resetPersistentStorageAdapter());

  const renderAsk = (s: ConfirmedScope) =>
    render(
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>
          <AiAskScreen />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );

  it('is refused without ai.use', () => {
    const view = renderAsk(scope([]));
    expect(view.getByText(/does not include AI/)).toBeTruthy();
  });

  it('sends the question, shows the advisory answer with its lookups, and keeps the workspace in view', async () => {
    mockScopedRead.mockResolvedValue(ok({available: true}));
    mockScopedWrite.mockResolvedValue({
      stillCurrent: true,
      result: ok({answer: 'You have 2 tasks due today.', advisory: true, lookups: [{name: 'upcoming_deadlines', status: 'OK'}], meta: {requestId: 'req_123456789abc', model: 'm'}}),
    });
    const view = renderAsk(scope(['ai.use']));
    expect(view.getByText(/Workspace: Ops/)).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('Question'), 'What is due today?');
    fireEvent.press(view.getByText('Ask'));
    await waitFor(() => expect(view.getByText('You have 2 tasks due today.')).toBeTruthy());
    expect(view.getByText('AI · advisory')).toBeTruthy();
    expect(view.getByText(/Looked up: upcoming deadlines/)).toBeTruthy();
    const [, path, , opts] = mockScopedWrite.mock.calls[0] as [unknown, string, unknown, {body: {question: string}}];
    expect(path).toBe('/workspaces/ws_a/ai/ask');
    expect(opts.body).toEqual({question: 'What is due today?'});
  });

  it('shows a plain message for exhausted credits instead of an answer', async () => {
    mockScopedRead.mockResolvedValue(ok({available: true}));
    mockScopedWrite.mockResolvedValue({stillCurrent: true, result: {ok: false, problem: {code: 'AI_CREDITS_EXHAUSTED', status: 402, title: 'x', type: 'x'}}});
    const view = renderAsk(scope(['ai.use']));
    fireEvent.changeText(view.getByLabelText('Question'), 'Overdue?');
    fireEvent.press(view.getByText('Ask'));
    await waitFor(() => expect(view.getByText(/AI credits are used up/)).toBeTruthy());
  });

  it('drops an answer that arrives after a workspace switch', async () => {
    mockScopedRead.mockResolvedValue(ok({available: true}));
    mockScopedWrite.mockResolvedValue({stillCurrent: false, result: ok({answer: 'Old workspace answer', lookups: []})});
    const view = renderAsk(scope(['ai.use']));
    fireEvent.changeText(view.getByLabelText('Question'), 'Overdue?');
    fireEvent.press(view.getByText('Ask'));
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalled());
    expect(view.queryByText('Old workspace answer')).toBeNull();
  });
});

describe('Part 14 — delivery center and analytics', () => {
  it('never calls an accepted message delivered', () => {
    expect(deliveryStatusView('SENT').label).toBe('Sent · not confirmed');
    expect(deliveryStatusView('ACCEPTED').tone).toBe('neutral');
    expect(deliveryStatusView('DELIVERED').label).toMatch(/provider confirmed/);
    expect(deliveryStatusView('UNKNOWN_OUTCOME').tone).toBe('warning');
  });

  it('builds server-side filters and omits empty ones', () => {
    expect(deliveryQuery({status: 'FAILED', channel: null, eventPrefix: 'task.', search: '  ', page: 2})).toEqual({page: 2, pageSize: 25, status: 'FAILED', eventPrefix: 'task.'});
  });

  it('reports the server total, not the loaded rows', () => {
    expect(pageSummary(25, 130)).toBe('Showing 25 of 130');
    expect(pageSummary(3, 3)).toBe('3 deliveries');
  });

  it('sums the whole server series and gives no rate without finished messages', () => {
    const t = analyticsTotals([
      {date: '2026-12-17', delivered: 8, accepted: 1, failed: 1, suppressed: 2, queued: 0, other: 0},
      {date: '2026-12-18', delivered: 0, accepted: 0, failed: 0, suppressed: 0, queued: 3, other: 0},
    ]);
    expect(t).toMatchObject({generated: 15, delivered: 8, sentUnconfirmed: 1, failed: 1, confirmedRate: 80});
    expect(analyticsTotals([]).confirmedRate).toBeNull();
  });

  it('parses delivery detail and analytics shapes; billing absent without billing rights', () => {
    const d = DeliveryDetailSchema.parse({
      id: 'd1', eventKey: 'task.assigned', channel: 'WHATSAPP', status: 'FAILED', recipient: '+91•••42', createdAt: '2026-12-18T00:00:00Z',
      providerAccepted: false, deliveryConfirmed: false, attempts: [{number: 1, status: 'FAILED', at: '2026-12-18T00:00:01Z'}],
      billing: null, actions: {retry: true, resolveUnknown: false},
    });
    expect(d.billing).toBeNull();
    const a = NotificationAnalyticsSchema.parse({windowDays: 7, from: 'a', to: 'b', series: [], bySender: [], fallbackCount: 0, errors: [], latency: [], reconciliation: null, costVisible: false});
    expect(a.costVisible).toBe(false);
  });

  it('gates the More hub entries on notifications.logs.view, never in a personal workspace', () => {
    const keysFor = (allowed: string[], isPersonal = false): string[] =>
      buildMoreHub({can: id => (allowed.includes(id) ? 'allowed' : 'denied'), activeModule: 'tasks', isPersonal, hasOrganization: true, receivedInvitations: 0}).flatMap(g => g.items.map(i => i.key));
    expect(keysFor(['notifications.logs'])).toEqual(expect.arrayContaining(['notification-deliveries', 'notification-analytics']));
    expect(keysFor([])).not.toContain('notification-deliveries');
    expect(keysFor(['notifications.logs'], true)).not.toContain('notification-deliveries');
    expect(keysFor(['ai.use'])).toContain('ai-ask');
  });

  it('lists deliveries, opens one and offers retry only when the server says so', async () => {
    mockScopedRead.mockReset();
    mockScopedRead.mockImplementation((_s: unknown, path: string) => {
      if (path.endsWith('/deliveries')) {
        return Promise.resolve(ok({total: 1, page: 1, pageSize: 25, items: [{id: 'd1', eventKey: 'task.assigned', channel: 'EMAIL', status: 'FAILED', recipientMasked: 'a•••@x.com', errorCode: 'TIMEOUT', createdAt: '2026-12-18T00:00:00Z'}]}));
      }
      return Promise.resolve(ok({
        id: 'd1', eventKey: 'task.assigned', channel: 'EMAIL', status: 'FAILED', recipient: 'a•••@x.com', createdAt: '2026-12-18T00:00:00Z',
        providerAccepted: false, deliveryConfirmed: false, attempts: [], billing: null, actions: {retry: false, resolveUnknown: false},
      }));
    });
    const s = scope(['notifications.logs.view']);
    const view = render(
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>
          <NotificationDeliveriesScreen {...({route: {params: undefined}, navigation: {navigate: jest.fn()}} as unknown as React.ComponentProps<typeof NotificationDeliveriesScreen>)} />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );
    await waitFor(() => expect(view.getByText('1 delivery')).toBeTruthy());
    fireEvent.press(view.getByTestId('delivery-d1'));
    await waitFor(() => expect(view.getByText('a•••@x.com')).toBeTruthy());
    expect(view.queryByText('Retry delivery')).toBeNull();
  });
});
