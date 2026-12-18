/**
 * Mobile Parts 3 & 4: task views and filters, workload confirmation, advisory proof summary.
 */
import {fireEvent, render, waitFor} from '@testing-library/react-native';
import React from 'react';

import {ProofAiSummarySchema} from '../../../src/features/tasks/api/proofAiSummary';
import {
  WORKLOAD_CONFIRMATION_REQUIRED,
  setWorkloadConfirm,
  withWorkloadConfirmation,
} from '../../../src/features/tasks/collab/workloadGate';
import {ProofAiSummaryCard} from '../../../src/features/tasks/detail/ProofAiSummaryCard';
import {EMPTY_FILTERS, buildQuery, filterChips, scopeBody} from '../../../src/features/tasks/workspace/logic';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';

const mockRequest = jest.fn();
jest.mock('../../../src/features/tasks/api/proofAiSummary', () => {
  const actual = jest.requireActual('../../../src/features/tasks/api/proofAiSummary');
  return {...actual, requestProofAiSummary: (...a: unknown[]) => mockRequest(...a)};
});

const NOW = new Date('2026-12-18T10:00:00');

describe('A2/A4 task views and filters', () => {
  it('maps every view onto the server task query scopes', () => {
    expect(scopeBody('assigned_by_me')).toEqual({scope: 'MINE', mineMode: 'ASSIGNED_BY_ME'});
    expect(scopeBody('watching')).toEqual({scope: 'MINE', mineMode: 'FOLLOWING'});
    expect(scopeBody('team')).toEqual({scope: 'DEPT'});
    expect(scopeBody('mine')).toMatchObject({scope: 'MINE', mineMode: 'ASSIGNED_TO_ME'});
    expect(scopeBody('all')).toEqual({scope: 'ALL'});
  });

  it('sends recurring, proof and approval filters to the server and shows removable chips', () => {
    const filters = {...EMPTY_FILTERS, recurring: true, needsProof: true, approval: 'AWAITING_APPROVAL' as const};
    const body = buildQuery({tab: 'all', filters, search: '', sort: 'DUE_DATE', offset: 0, now: NOW});
    expect(body).toMatchObject({isRecurring: true, requiresCompletionProof: true, presetKey: 'AWAITING_APPROVAL'});
    const chips = filterChips(filters);
    expect(chips.map(c => c.label)).toEqual(expect.arrayContaining(['Recurring', 'Needs proof', 'Awaiting approval']));
    const withoutRecurring = chips.find(c => c.key === 'recurring')?.next;
    expect(withoutRecurring?.recurring).toBe(false);
  });

  it('keeps "due today" when an approval preset already uses presetKey', () => {
    const body = buildQuery({
      tab: 'all',
      filters: {...EMPTY_FILTERS, due: 'today', approval: 'CHANGES_REQUESTED'},
      search: '',
      sort: 'DUE_DATE',
      offset: 0,
      now: NOW,
    });
    expect(body.presetKey).toBe('CHANGES_REQUESTED');
    expect(body.dueAfter).toBeDefined();
    expect(body.dueBefore).toBeDefined();
    expect(new Date(body.dueBefore as string).getTime() - new Date(body.dueAfter as string).getTime()).toBeLessThan(86_400_000);
  });

  it('treats views saved before these filters existed as having them off', () => {
    const legacy = {statuses: [], priorities: [], assignee: null, project: null, due: null, completion: null};
    const body = buildQuery({tab: 'all', filters: legacy, search: '', sort: 'DUE_DATE', offset: 0, now: NOW});
    expect(body.isRecurring).toBeUndefined();
    expect(body.requiresCompletionProof).toBeUndefined();
    expect(filterChips(legacy)).toEqual([]);
  });
});

describe('B4 workload confirmation', () => {
  afterEach(() => setWorkloadConfirm(null));
  const refused = {result: {ok: false, problem: {code: WORKLOAD_CONFIRMATION_REQUIRED, detail: 'Assigning Asha exceeds the overloaded threshold.'}}};
  const blocked = {result: {ok: false, problem: {code: 'WORKLOAD_OVERLOAD_BLOCKED', detail: 'Blocked.'}}};
  const ok = {result: {ok: true}};

  it('resends with the override only after the person confirms', async () => {
    const confirm = jest.fn().mockResolvedValue(true);
    setWorkloadConfirm(confirm);
    const send = jest.fn().mockResolvedValueOnce(refused).mockResolvedValueOnce(ok);
    await expect(withWorkloadConfirmation(send)).resolves.toBe(ok);
    expect(send.mock.calls).toEqual([[false], [true]]);
    expect(confirm).toHaveBeenCalledWith('Assigning Asha exceeds the overloaded threshold.');
  });

  it('does not override when the person cancels, and never asks for a BLOCK', async () => {
    const confirm = jest.fn().mockResolvedValue(false);
    setWorkloadConfirm(confirm);
    const send = jest.fn().mockResolvedValue(refused);
    await expect(withWorkloadConfirmation(send)).resolves.toBe(refused);
    expect(send).toHaveBeenCalledTimes(1);

    const sendBlocked = jest.fn().mockResolvedValue(blocked);
    confirm.mockClear();
    await expect(withWorkloadConfirmation(sendBlocked)).resolves.toBe(blocked);
    expect(confirm).not.toHaveBeenCalled();
    expect(sendBlocked).toHaveBeenCalledTimes(1);
  });
});

describe('B3 advisory proof summary', () => {
  const scope = {workspaceId: 'ws_1', accountId: 'acc_1', epoch: 1} as unknown as ConfirmedScope;
  const READY = {
    advisory: true,
    humanReviewRequired: true,
    notice: 'AI summary for reviewers. It is advisory.',
    status: 'READY',
    proof: {id: 'p1', version: 2, status: 'SUBMITTED', proofType: 'PHOTO'},
    analysedFiles: [],
    notAnalysed: [{fileName: 'site.pdf', reason: 'Only images are analysed.'}],
    summary: {
      overview: 'A tiled wall with a ladder.',
      visibleElements: ['ladder'],
      visibleText: [],
      relevantObservations: ['Tiles look finished'],
      potentialInconsistencies: ['Timestamp missing'],
      missingOrUnclear: [],
      questionsForReviewer: ['Is this the right room?'],
    },
    meta: {requestId: 'r', model: 'm', cached: false, latencyMs: 10},
  };

  beforeEach(() => mockRequest.mockReset());

  it('accepts only the advisory contract from the server', () => {
    expect(ProofAiSummarySchema.safeParse(READY).success).toBe(true);
    expect(ProofAiSummarySchema.safeParse({...READY, advisory: false}).success).toBe(false);
  });

  it('asks only on request, shows the advisory notice and files it could not read', async () => {
    mockRequest.mockResolvedValue({stillCurrent: true, result: {ok: true, data: ProofAiSummarySchema.parse(READY)}});
    const screen = render(<ProofAiSummaryCard scope={scope} taskId="t1" proofId="p1" online />);
    expect(mockRequest).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Summarise evidence'));
    await waitFor(() => expect(screen.getByText('A tiled wall with a ladder.')).toBeTruthy());
    expect(mockRequest).toHaveBeenCalledWith(scope, 't1', 'p1');
    expect(screen.getByText('AI summary for reviewers. It is advisory.')).toBeTruthy();
    expect(screen.getByText('site.pdf: Only images are analysed.')).toBeTruthy();
    expect(screen.queryByText(/Approve|Accept/)).toBeNull();
  });

  it('shows the server reason when AI is off or out of credit', async () => {
    mockRequest.mockResolvedValue({stillCurrent: true, result: {ok: false, isNetworkError: false, problem: {detail: 'AI is switched off for this workspace.'}}});
    const screen = render(<ProofAiSummaryCard scope={scope} taskId="t1" proofId="p1" online />);
    fireEvent.press(screen.getByText('Summarise evidence'));
    await waitFor(() => expect(screen.getByText('AI is switched off for this workspace.')).toBeTruthy());
    expect(screen.getByText('Try again')).toBeTruthy();
  });
});
