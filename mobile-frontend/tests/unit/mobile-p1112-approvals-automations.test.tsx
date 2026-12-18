/**
 * Mobile Parts 11 & 12: approval reports and Automations (Quick Rules) on mobile.
 */
import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';
import {Alert} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {metricText, periodFrom, rowCard, ApprovalReportSchema} from '../../src/features/approvals/reportsApi';
import {AutomationListSchema, usageText} from '../../src/features/automations/api';
import {AutomationsScreen} from '../../src/features/automations/screens/AutomationsScreen';
import {ScopeContext, type ConfirmedScope} from '../../src/features/workspaces';
import {buildMoreHub} from '../../src/features/workspaces/moreHub';

const mockScopedRead = jest.fn();
const mockScopedWrite = jest.fn();
jest.mock('../../src/api/scoped', () => {
  const actual = jest.requireActual('../../src/api/scoped');
  return {...actual, scopedRead: (...a: unknown[]) => mockScopedRead(...a), scopedWrite: (...a: unknown[]) => mockScopedWrite(...a)};
});
jest.mock('@react-navigation/native', () => ({useNavigation: () => ({navigate: jest.fn()})}));
jest.mock('../../src/infrastructure/haptics/hapticsAdapter', () => ({triggerHaptic: jest.fn()}));

const SAFE = {frame: {x: 0, y: 0, width: 390, height: 844}, insets: {top: 44, left: 0, right: 0, bottom: 34}};

function scope(grants: string[], workspaceId = 'ws_auto'): ConfirmedScope {
  return {
    epoch: 1,
    accountId: 'u1',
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
    enabledModules: ['tasks'],
    memberModuleAccess: null,
    activeModule: 'tasks',
    confirmedAt: 0,
  };
}

describe('Approval reports (A14)', () => {
  it('shows a dash for figures the server could not compute, never zero', () => {
    expect(metricText(null)).toBe('—');
    expect(metricText(0)).toBe('0');
    expect(metricText(87.25, '%')).toBe('87.3%');
    expect(metricText(4.04, 'h')).toBe('4 h');
  });

  it('turns a report row into a card using the server column labels', () => {
    const card = rowCard(
      {id: 'a1', task: 'T-12 Fix pump', submittedBy: 'Asha', dueAt: '2026-12-01T10:00:00Z', waitingFor: ''},
      {task: 'Task', submittedBy: 'Submitted by', dueAt: 'Approval due', waitingFor: 'Waiting for'},
    );
    expect(card.title).toBe('T-12 Fix pump');
    expect(card.lines[0]).toBe('Submitted by: Asha');
    expect(card.lines[2]).toBe('Waiting for: —');
  });

  it('limits the period on the server, or not at all for all time', () => {
    const now = new Date('2026-12-31T00:00:00Z');
    expect(periodFrom('all', now)).toBeUndefined();
    expect(periodFrom('30d', now)?.slice(0, 10)).toBe('2026-12-01');
  });

  it('parses the server report shape', () => {
    const parsed = ApprovalReportSchema.parse({key: 'overdue', truncated: false, summary: {total: 3, slaCompliance: null}, columns: {task: 'Task'}, rows: [{id: 'r', task: 'X'}]});
    expect(parsed.summary.slaCompliance).toBeNull();
  });
});

describe('Automations (Part 12)', () => {
  const RULES = {
    rules: [
      {id: 'r1', name: 'Overdue nudge', status: 'ACTIVE', summary: 'When a task is overdue → notify assignee', actionLabels: ['Notify'], totalRuns: 12, lastRunAt: '2026-12-18T08:00:00Z'},
      {id: 'r2', name: 'Weekly digest', status: 'PAUSED', triggerLabel: 'Every Monday', actionLabels: ['Send report'], totalRuns: 3},
    ],
    stats: {total: 2, active: 1, paused: 1, draft: 0, error: 0},
  };
  const USAGE = {rules: {used: 2, limit: 20}, activeRules: {used: 1, limit: null}, monthlyRuns: {used: 15, limit: 1000}};

  beforeEach(() => {
    mockScopedRead.mockReset().mockImplementation((_s: unknown, path: string) => {
      if (path.endsWith('/usage')) return Promise.resolve({ok: true, status: 200, data: USAGE});
      if (path.endsWith('/runs')) return Promise.resolve({ok: true, status: 200, data: {total: 1, page: 1, runs: [{id: 'run1', ruleId: 'r2', status: 'FAILED', mode: 'LIVE', ruleName: 'Weekly digest', createdAt: '2026-12-17T08:00:00Z', durationMs: 2300, error: 'SMTP refused', version: 3}]}});
      return Promise.resolve({ok: true, status: 200, data: AutomationListSchema.parse(RULES)});
    });
    mockScopedWrite.mockReset().mockResolvedValue({stillCurrent: true, result: {ok: true, status: 200, data: {}}});
  });

  const renderScreen = (s: ConfirmedScope) =>
    render(
      <SafeAreaProvider initialMetrics={SAFE}>
        <ScopeContext.Provider value={s}>
          <AutomationsScreen />
        </ScopeContext.Provider>
      </SafeAreaProvider>,
    );

  it('formats plan usage with and without a limit', () => {
    expect(usageText({used: 2, limit: 20})).toBe('2 of 20');
    expect(usageText({used: 1, limit: null})).toBe('1');
    expect(usageText({})).toBe('—');
  });

  it('is refused without automation.read and makes no request', () => {
    const screen = renderScreen(scope([], 'ws_none'));
    expect(screen.getByText(/aren’t available/)).toBeTruthy();
    expect(mockScopedRead).not.toHaveBeenCalled();
  });

  it('lists rules with usage, shows runs, and switches a paused rule on only after confirmation', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find(b => b.text === 'Switch on')?.onPress?.());
    const screen = renderScreen(scope(['automation.read', 'automation.history', 'automation.activate']));
    await waitFor(() => expect(screen.getByText('Overdue nudge')).toBeTruthy());
    expect(screen.getByText('2 of 20')).toBeTruthy();
    fireEvent.press(screen.getByTestId('automation-r2'));
    await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy());
    fireEvent.press(screen.getByText('Switch on'));
    expect(alert).toHaveBeenCalled();
    await waitFor(() => expect(mockScopedWrite).toHaveBeenCalledWith(expect.anything(), '/workspaces/ws_auto/automations/r2/activate', expect.anything(), {method: 'POST'}));
    alert.mockRestore();
  });

  it('appears in More only with the right permissions', () => {
    const keys = (allowed: string[]) =>
      buildMoreHub({can: id => (allowed.includes(id) ? 'allowed' : 'denied'), activeModule: 'tasks', isPersonal: false, hasOrganization: true, receivedInvitations: 0}).flatMap(g => g.items.map(i => i.key));
    expect(keys(['automations.read'])).toContain('automations');
    expect(keys(['approvals.reports'])).toContain('approval-reports');
    expect(keys([])).not.toContain('automations');
    expect(keys([])).not.toContain('approval-reports');
  });
});
