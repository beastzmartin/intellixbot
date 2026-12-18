/**
 * DEC-351: Notification Command Center on mobile.
 *  - More → Workspace administration shows "Alerts & wallet" only for people with notification, billing or
 *    integration administration rights, never in personal workspaces or for guests.
 *  - Money parsing/formatting stays in integer minor units.
 *  - Sender changes that can charge the wallet ask for confirmation; own-only changes do not.
 *  - Sections the server left out (permission-safe overview) are not shown.
 */
import {act, fireEvent, render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import type {ReactTestInstance} from 'react-test-renderer';

import {evaluateCapability, type CapabilityId} from '../../src/access/capabilities';
// jest.mock calls below are hoisted above these imports by babel-jest.
import {deliveryDetail, deliveryErrorLabel, eventLabel, formatMoney, officialStatus, modeMayCharge, parseAmount, routeLabel, topActions, visibleSections} from '../../src/features/notification-center/logic';
import {NotificationCommandCenterScreen} from '../../src/features/notification-center/NotificationCommandCenterScreen';
import type {ChannelModes, Overview, SenderModes} from '../../src/features/notification-center/schemas';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';

const mockWrites: Array<{path: string; body: unknown}> = [];
const mockData: Record<string, unknown> = {};
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {
    ...actual,
    invalidateScoped: jest.fn(),
    useScopedQuery: (args: {key: ReadonlyArray<string>; enabled: boolean}) => {
      const k = args.key.join(':');
      const data = args.enabled ? mockData[k] ?? null : null;
      return {status: data ? 'ready' : args.enabled ? 'loading' : 'disabled', data, error: null, refreshing: false, refresh: () => undefined};
    },
    scopedWrite: jest.fn(async (_scope: unknown, path: string, _schema: unknown, opts: {body: unknown}) => {
      mockWrites.push({path, body: opts.body});
      return {result: {ok: true, data: mockData['ncc:modes']}, stillCurrent: true};
    }),
  };
});
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn()})}));


function scope(over: Partial<ConfirmedScope> = {}): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'acc_1',
    workspaceId: 'ws_1',
    workspaceName: 'Acme Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: null,
    organizationName: null,
    memberType: 'MEMBER',
    roleName: 'Admin',
    grants: new Set<string>(),
    enabledModules: ['tasks'],
    memberModuleAccess: null,
    navigationAttendanceAvailable: true,
    navigationHrmsAvailable: true,
    activeModule: 'tasks',
    confirmedAt: 0,
    ...over,
  } as ConfirmedScope;
}

const NO_ORG = new Map<string, 'allowed' | 'denied'>();
const adminKeys = (s: ConfirmedScope): string[] =>
  buildMoreHub({can: (id: CapabilityId) => evaluateCapability(id, s, NO_ORG), activeModule: 'tasks', isPersonal: s.isPersonal, hasOrganization: false, receivedInvitations: 0})
    .find(g => g.id === 'admin')
    ?.items.map(i => i.key) ?? [];

describe('More hub entry (DEC-351)', () => {
  it('33. appears under Workspace administration for notification, billing or integration admins', () => {
    for (const grant of ['notifications.manage', 'notifications.logs.view', 'billing.view', 'integrations.read']) {
      expect(adminKeys(scope({grants: new Set([grant])}))).toContain('alerts-wallet');
    }
  });
  it('is hidden for plain members, guests and personal workspaces', () => {
    expect(adminKeys(scope({grants: new Set(['task.read'])}))).not.toContain('alerts-wallet');
    expect(adminKeys(scope({grants: new Set(['notifications.manage']), memberType: 'GUEST'}))).not.toContain('alerts-wallet');
    expect(adminKeys(scope({grants: new Set(['notifications.manage', 'billing.view']), isPersonal: true, workspaceType: 'PERSONAL'}))).not.toContain('alerts-wallet');
  });
});

describe('money and routing helpers', () => {
  it('parses amounts into minor units without float drift', () => {
    expect(parseAmount('500')).toBe(50000);
    expect(parseAmount('0.29')).toBe(29);
    expect(parseAmount('499.5')).toBe(49950);
    expect(parseAmount('1.005')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
  it('formats minor units for display', () => {
    expect(formatMoney(null, 'INR')).toBe('—');
    expect(formatMoney(12345, 'INR')).toMatch(/123\.45/);
  });
  it('flags only modes that can use the paid official sender', () => {
    const cm = {route: null, officialRate: {amountMinor: 80, unitSize: 1, currency: 'INR'}, options: []} as ChannelModes;
    expect(modeMayCharge(cm, 'WORKSPACE_OWN')).toBe(false);
    expect(modeMayCharge(cm, 'INTELLIX_OFFICIAL')).toBe(true);
    expect(modeMayCharge({...cm, officialRate: null}, 'INTELLIX_OFFICIAL')).toBe(false);
  });
  it('labels a route that has no usable sender', () => {
    expect(routeLabel({channel: 'EMAIL', mode: 'WORKSPACE_OWN', modeSource: 'EXPLICIT', hasWorkspaceConnection: false, connectionStatus: null, officialPermitted: true, primary: 'NONE', fallbackPermitted: false})).toEqual({tone: 'danger', label: 'No sender available'});
  });
});

const baseOverview = (over: Partial<Overview> = {}): Overview => ({
  generatedAt: new Date().toISOString(),
  access: {notifications: true, notificationsManage: true, logs: false, retry: false, billing: false, billingManage: false, integrations: false, integrationsManage: false},
  financial: null,
  delivery: null,
  channels: null,
  actions: [
    {code: 'B', severity: 'info', title: 'Info', detail: '', view: 'overview'},
    {code: 'A', severity: 'critical', title: 'Critical', detail: '', view: 'wallet'},
  ],
  ...over,
});

const modesData: SenderModes = {
  canManage: true,
  canAuthorizeCharges: true,
  whatsapp: {
    route: {channel: 'WHATSAPP', mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', modeSource: 'DERIVED', hasWorkspaceConnection: true, connectionStatus: 'CONNECTED', officialPermitted: true, primary: 'WORKSPACE', fallbackPermitted: true},
    officialRate: {amountMinor: 80, unitSize: 1, currency: 'INR'},
    options: [
      {mode: 'INTELLIX_OFFICIAL', available: true, reason: null},
      {mode: 'WORKSPACE_OWN', available: true, reason: null},
      {mode: 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK', available: true, reason: null},
    ],
  },
  email: {route: null, officialRate: null, options: []},
};

function renderScreen(s: ConfirmedScope) {
  return render(
    <SafeAreaProvider initialMetrics={{frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 0, left: 0, right: 0, bottom: 0}}}>
      <ScopeContext.Provider value={s}>
        <NotificationCommandCenterScreen />
      </ScopeContext.Provider>
    </SafeAreaProvider>,
  );
}

describe('screen (permission-safe sections)', () => {
  beforeEach(() => {
    mockWrites.length = 0;
    for (const k of Object.keys(mockData)) delete mockData[k];
  });

  it('31. sorts urgent actions first and hides wallet data the server left out', () => {
    const o = baseOverview();
    expect(topActions(o).map(a => a.code)).toEqual(['A', 'B']);
    expect(visibleSections(o)).toEqual({wallet: false, senders: true, health: false, failures: false});
    mockData['ncc:overview'] = o;
    mockData['ncc:modes'] = modesData;
    const view = renderScreen(scope({grants: new Set(['notifications.manage'])}));
    expect(view.queryByText('Wallet')).toBeNull();
    expect(view.getByText('WhatsApp sender')).toBeTruthy();
  });

  it('33b. switching to own-only sends no charge acknowledgement and needs no confirmation', async () => {
    mockData['ncc:overview'] = baseOverview();
    mockData['ncc:modes'] = modesData;
    const view = renderScreen(scope({grants: new Set(['notifications.manage'])}));
    fireEvent.press(view.getAllByText('Change')[0] as ReactTestInstance);
    await act(async () => {
      fireEvent.press(view.getByText('Your own account only'));
    });
    expect(mockWrites).toEqual([{path: '/workspaces/ws_1/notifications/sender-modes', body: {channel: 'WHATSAPP', mode: 'WORKSPACE_OWN'}}]);
  });

  it('a paid sender asks first, then sends the acknowledgement', async () => {
    mockData['ncc:overview'] = baseOverview();
    mockData['ncc:modes'] = modesData;
    const view = renderScreen(scope({grants: new Set(['notifications.manage', 'billing.manage'])}));
    fireEvent.press(view.getAllByText('Change')[0] as ReactTestInstance);
    fireEvent.press(view.getByText('Intellix.Bot official'));
    expect(mockWrites).toHaveLength(0);
    expect(view.getByText('This sender can charge the wallet')).toBeTruthy();
    await act(async () => {
      fireEvent.press(view.getByText('Use this sender'));
    });
    expect(mockWrites[0]).toEqual({path: '/workspaces/ws_1/notifications/sender-modes', body: {channel: 'WHATSAPP', mode: 'INTELLIX_OFFICIAL', acknowledgeCharges: true}});
  });
});

describe('failure rows use plain words', () => {
  it('labels events, errors and hides address placeholders', () => {
    expect(eventLabel('billing.wallet_low_balance')).toBe('Wallet low balance');
    expect(deliveryErrorLabel('NO_EMAIL_ADDRESS')).toBe('No email address on file');
    expect(deliveryErrorLabel('SOMETHING_NEW')).toBe('Something new');
    expect(deliveryErrorLabel(null)).toBe('Failed');
    expect(deliveryDetail('EMAIL', 'device-tokens', '2026-12-11T15:43:44Z')).not.toContain('device-tokens');
    expect(deliveryDetail('EMAIL', 'qa***@example.com', '2026-12-11T15:43:44Z')).toContain('Email · qa***@example.com');
  });
});

describe('official sender status matches the web', () => {
  it('is available only when enabled and configured', () => {
    expect(officialStatus({enabled: true, emergencyStopped: false, configured: false}).label).toBe('Unavailable');
    expect(officialStatus({enabled: true, emergencyStopped: false, configured: true}).label).toBe('Available');
    expect(officialStatus({enabled: true, emergencyStopped: true, configured: true}).label).toBe('Stopped by platform');
  });
});
