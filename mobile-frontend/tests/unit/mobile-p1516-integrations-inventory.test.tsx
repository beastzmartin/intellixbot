/**
 * Mobile Parts 15 & 16: integrations hub and inventory stock.
 */
import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {FEATURE_PARITY_REGISTRY} from '../../src/access/featureParityRegistry';
import {IntegrationsHubScreen} from '../../src/features/integrations/IntegrationsHubScreen';
import {catalogState, disconnectConsequence, groupCatalog, healthView} from '../../src/features/integrations/logic';
import {CatalogSchema, ConnectionSchema, type CatalogEntry} from '../../src/features/integrations/schemas';
import {StockPostScreen} from '../../src/features/inventory/screens/StockPostScreen';
import {postingBody, stockQuery} from '../../src/features/inventory/stock/api';
import {stockErrorMessage, validCost, validQuantity} from '../../src/features/inventory/stock/logic';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';

const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {...actual, scopedRead: (...a: unknown[]) => mockScopedRead(...a), scopedWrite: (...a: unknown[]) => mockScopedWrite(...a)};
});
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn(), goBack: jest.fn()})}));
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));
jest.mock('../../src/infrastructure/offline/useConnectivity', () => ({useIsOnline: () => true}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};
const ok = <T,>(data: T) => ({ok: true, status: 200, data});

function scope(grants: string[], modules: string[] = ['tasks', 'records', 'inventory']): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'u1',
    workspaceId: 'ws_1',
    workspaceName: 'Ops',
    workspaceType: 'ORGANIZATION',
    isPersonal: false,
    isOwner: false,
    organizationId: 'org_1',
    organizationName: 'Org',
    memberType: 'MEMBER',
    roleName: 'Admin',
    grants: new Set(['workspace.read', ...grants]),
    enabledModules: modules,
    memberModuleAccess: null,
    activeModule: 'tasks',
    confirmedAt: 0,
  } as ConfirmedScope;
}

const wrap = (s: ConfirmedScope, node: React.ReactNode) => (
  <SafeAreaProvider initialMetrics={SAFE}>
    <ScopeContext.Provider value={s}>{node}</ScopeContext.Provider>
  </SafeAreaProvider>
);

const ENTRY = (over: Partial<CatalogEntry>): CatalogEntry =>
  CatalogSchema.parse([
    {
      key: 'SMTP',
      name: 'SMTP email',
      vendor: 'Any',
      category: 'EMAIL',
      scope: 'WORKSPACE',
      summary: 'Own mail server',
      capabilities: ['TLS'],
      requirements: [],
      availability: {available: true, reason: null, reasonCode: null},
      connectionCount: 0,
      connectedCount: 0,
      health: null,
      canView: true,
      canConfigure: true,
      ...over,
    },
  ])[0] as CatalogEntry;

describe('Part 15 — integrations hub logic', () => {
  it('never shows an unavailable or unconnected integration as connected', () => {
    expect(catalogState(ENTRY({availability: {available: false, reason: 'Not in plan', reasonCode: 'NOT_IN_PLAN'}, connectedCount: 1})).label).toBe('Unavailable');
    expect(catalogState(ENTRY({})).label).toBe('Not connected');
    expect(catalogState(ENTRY({connectionCount: 1})).label).toBe('Set up, not active');
    expect(catalogState(ENTRY({connectionCount: 1, connectedCount: 1, health: 'HEALTHY'})).label).toBe('Connected');
    expect(catalogState(ENTRY({connectionCount: 1, connectedCount: 1, health: 'FAILING'})).label).toBe('Failing');
  });

  it('maps unknown health values to “not checked” rather than healthy', () => {
    const c = ConnectionSchema.parse({id: 'c', scope: 'WORKSPACE', providerKey: 'SMTP', providerName: 'SMTP', status: 'CONNECTED', health: 'SOMETHING_NEW', isEnabled: true, createdAt: 'x'});
    expect(healthView(c.health).label).toBe('Not checked yet');
  });

  it('drops credential fields the server might send by mistake', () => {
    const c = ConnectionSchema.parse({id: 'c', scope: 'WORKSPACE', providerKey: 'SMTP', providerName: 'SMTP', status: 'CONNECTED', health: 'HEALTHY', isEnabled: true, createdAt: 'x', credentialsEncrypted: 'secret', config: {password: 'p'}, credentialHints: {password: '••••42'}});
    expect((c as Record<string, unknown>).credentialsEncrypted).toBeUndefined();
    expect((c as Record<string, unknown>).config).toBeUndefined();
    expect(c.credentialHints).toEqual({password: '••••42'});
  });

  it('hides entries the person may not view and searches capabilities', () => {
    const groups = groupCatalog([ENTRY({}), ENTRY({key: 'MCP_CLIENT', name: 'MCP', category: 'AI', canView: false})], 'tls');
    expect(groups.map(g => g.category)).toEqual(['EMAIL']);
  });

  it('states what disconnecting does, and that external records stay', () => {
    expect(disconnectConsequence({providerKey: 'GOOGLE_CALENDAR', scope: 'PERSONAL'})).toMatch(/not deleted/);
    expect(disconnectConsequence({providerKey: 'WHATSAPP_CLOUD', scope: 'WORKSPACE'})).toMatch(/may be charged/);
  });

  it('renders the catalog from the server with honest states', async () => {
    mockScopedRead.mockReset();
    mockScopedRead.mockImplementation((_s: unknown, path: string) =>
      Promise.resolve(
        path.endsWith('/catalog')
          ? ok([
              {key: 'GOOGLE_CALENDAR', name: 'Google Calendar', vendor: 'Google', category: 'CALENDAR', scope: 'PERSONAL', summary: 'Tasks on your calendar', capabilities: [], requirements: [], availability: {available: true, reason: null}, connectionCount: 0, connectedCount: 0, health: null, canView: true, canConfigure: true},
              {key: 'WHATSAPP_CLOUD', name: 'WhatsApp Business', vendor: 'Meta', category: 'MESSAGING', scope: 'WORKSPACE', summary: 'Own number', capabilities: [], requirements: [], availability: {available: false, reason: 'Not in plan'}, connectionCount: 0, connectedCount: 0, health: null, canView: true, canConfigure: false},
            ])
          : ok([]),
      ),
    );
    const view = render(wrap(scope([]), <IntegrationsHubScreen />));
    await waitFor(() => expect(view.getByText('Google Calendar')).toBeTruthy());
    expect(view.getByText('Not connected')).toBeTruthy();
    expect(view.getByText('Unavailable')).toBeTruthy();
    expect(view.getByText(/Not available yet: .*webhooks/)).toBeTruthy();
    expect(view.queryByText('Tool approvals')).toBeNull();
  });
});

describe('Part 16 — stock posting rules', () => {
  it('validates decimal quantities like the server', () => {
    expect(validQuantity('12.5')).toBeNull();
    expect(validQuantity('0')).not.toBeNull();
    expect(validQuantity('-1')).not.toBeNull();
    expect(validQuantity('1e3')).not.toBeNull();
    expect(validQuantity('1.1234567')).not.toBeNull();
    expect(validCost('')).toBeNull();
    expect(validCost('12.12345')).not.toBeNull();
  });

  it('builds the exact DTO bodies, with no cost on issues and required notes on adjustments', () => {
    const base = {idempotencyKey: 'mob-1234567890', locationId: 'loc', itemId: 'it', quantity: ' 3 '};
    expect(postingBody({...base, kind: 'receive', reasonCode: 'EXTERNAL_SUPPLY', unitCost: '0', zeroCostConfirmed: true, reference: 'INV-9'})).toEqual({
      idempotencyKey: 'mob-1234567890',
      locationId: 'loc',
      reasonCode: 'EXTERNAL_SUPPLY',
      lines: [{itemId: 'it', quantity: '3', unitCost: '0', zeroCostConfirmed: true}],
      externalReference: 'INV-9',
    });
    expect(postingBody({...base, kind: 'issue', reasonCode: 'CONSUMPTION', unitCost: '5', reference: 'Asha'})).toEqual({
      idempotencyKey: 'mob-1234567890',
      locationId: 'loc',
      reasonCode: 'CONSUMPTION',
      lines: [{itemId: 'it', quantity: '3'}],
      recipientReference: 'Asha',
    });
    expect(postingBody({...base, kind: 'adjust', reasonCode: 'DAMAGE', direction: 'DECREASE', notes: 'Crushed'})).toMatchObject({direction: 'DECREASE', notes: 'Crushed'});
  });

  it('sends only the filters that are set', () => {
    expect(stockQuery({search: ' ', status: 'ALL', locationId: null})).toEqual({page: 1, pageSize: 30});
    expect(stockQuery({status: 'LOW', locationId: 'l1', page: 2})).toEqual({page: 2, pageSize: 30, status: 'LOW', locationId: 'l1'});
  });

  it('explains insufficient stock in plain words', () => {
    expect(stockErrorMessage('INSUFFICIENT_AVAILABLE_STOCK', 'x')).toMatch(/Not enough available stock/);
    expect(stockErrorMessage('UNKNOWN_CODE', 'Server says no')).toBe('Server says no');
  });

  it('reuses the idempotency key when the same entry is retried, and makes a new one after an edit', async () => {
    mockScopedRead.mockReset();
    mockScopedWrite.mockReset();
    mockScopedRead.mockResolvedValue(ok([{id: 'loc1', name: 'Main store', code: 'MS', isStockHolding: true, status: 'ACTIVE'}]));
    mockScopedWrite.mockResolvedValue({stillCurrent: true, result: {ok: false, problem: {status: 504, title: 'timeout', type: 'x', detail: 'Timed out'}}});
    const props = {route: {key: 'k', name: 'InventoryStockPost', params: {kind: 'issue', itemId: 'item1', itemName: 'Cement'}}, navigation: {goBack: jest.fn(), navigate: jest.fn()}};
    const view = render(wrap(scope(['inventory.stock.issue']), <StockPostScreen {...(props as unknown as React.ComponentProps<typeof StockPostScreen>)} />));
    await waitFor(() => expect(view.getByText('Main store')).toBeTruthy());
    fireEvent.changeText(view.getByLabelText('Quantity (base unit)'), '2');
    fireEvent.press(view.getAllByText('Issue stock')[0] as never);
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalledTimes(1));
    fireEvent.press(view.getAllByText('Issue stock')[0] as never);
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalledTimes(2));
    const key = (i: number) => ((mockScopedWrite.mock.calls[i] as unknown[])[3] as {idempotencyKey: string}).idempotencyKey;
    expect(key(0)).toMatch(/^mob-/);
    expect(key(1)).toBe(key(0));
    fireEvent.changeText(view.getByLabelText('Quantity (base unit)'), '3');
    fireEvent.press(view.getAllByText('Issue stock')[0] as never);
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalledTimes(3));
    expect(key(2)).not.toBe(key(0));
    const [, path] = mockScopedWrite.mock.calls[0] as [unknown, string];
    expect(path).toBe('/workspaces/ws_1/inventory/stock/issues');
  });

  it('refuses the form without the issue permission', () => {
    const props = {route: {key: 'k', name: 'InventoryStockPost', params: {kind: 'issue'}}, navigation: {goBack: jest.fn(), navigate: jest.fn()}};
    const view = render(wrap(scope(['inventory.stock.read']), <StockPostScreen {...(props as unknown as React.ComponentProps<typeof StockPostScreen>)} />));
    expect(view.getByText(/needs the matching inventory permission/)).toBeTruthy();
  });
});

describe('Parts 15 & 16 — navigation and parity registry', () => {
  const keysFor = (allowed: string[]): string[] =>
    buildMoreHub({can: id => (allowed.includes(id) ? 'allowed' : 'denied'), activeModule: 'tasks', isPersonal: false, hasOrganization: true, receivedInvitations: 0}).flatMap(g => g.items.map(i => i.key));

  it('shows Stock, Movements and Integrations only with their capabilities', () => {
    expect(keysFor(['inventory.stock', 'inventory.ledger', 'integrations.hub'])).toEqual(expect.arrayContaining(['inventory-stock', 'inventory-movements', 'integrations']));
    expect(keysFor([])).not.toEqual(expect.arrayContaining(['inventory-stock']));
    expect(keysFor([])).not.toContain('integrations');
  });

  it('no longer claims webhooks, and lists missing inventory features as planned', () => {
    const integrations = FEATURE_PARITY_REGISTRY.find(e => e.id === 'admin.integrations');
    if (integrations == null) {
      throw new Error('missing registry row');
    }
    expect(integrations.mobileRoute).toBe('MoreTab/IntegrationsHub');
    expect(integrations.webHandoffNote).not.toMatch(/webhook/i);
    expect(FEATURE_PARITY_REGISTRY.find(e => e.id === 'inventory.assets_procurement')?.baselineStatus).toBe('Planned');
  });
});
