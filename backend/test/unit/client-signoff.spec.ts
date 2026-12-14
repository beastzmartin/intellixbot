import { combineAnswers } from '../../src/modules/clients/services/client-signoff.helper';

type Answer = Parameters<typeof combineAnswers>[0][number];
let clock = 0;
const said = (clientId: string | null, status: string, extra: Partial<Answer> = {}): Answer => ({
  clientId,
  status,
  approvalStageId: null,
  reviewedByUserId: null,
  reviewedAt: status === 'AWAITING_CLIENT_APPROVAL' ? null : new Date(++clock * 1000),
  requestedAt: new Date(++clock * 1000),
  ...extra,
});
const together = (answers: Answer[], gone: string[] = []) =>
  combineAnswers(answers, {
    mayAnswer: (id) => !gone.includes(id),
    clientOfUser: (id) => id.replace('user-of-', ''),
  });
const WAITING = 'AWAITING_CLIENT_APPROVAL';

describe('What several clients say together about one deliverable', () => {
  it('is approved only when everybody who was asked approved', () => {
    expect(together([])).toBeNull();
    expect(together([said('a', 'APPROVED')])).toBe('APPROVED');
    expect(together([said('a', 'APPROVED'), said('b', WAITING)])).toBe(WAITING);
    expect(together([said('a', 'APPROVED'), said('b', 'APPROVED')])).toBe('APPROVED');
  });
  it('lets one "no" stand whatever the others say, and however late', () => {
    expect(together([said('a', 'REJECTED'), said('b', 'APPROVED')])).toBe('REJECTED');
    expect(together([said('a', 'CHANGES_REQUESTED'), said('b', 'APPROVED'), said('c', WAITING)])).toBe('CHANGES_REQUESTED');
    expect(together([said('a', 'CHANGES_REQUESTED'), said('b', 'REJECTED')])).toBe('REJECTED');
  });
  it('takes the latest answer of a client, and waits while they are asked again', () => {
    expect(together([said('a', 'REJECTED'), said('a', 'APPROVED')])).toBe('APPROVED');
    expect(together([said('a', 'REJECTED'), said('a', WAITING)])).toBe(WAITING);
  });
  it('does not wait for clients who left, but keeps their approval', () => {
    expect(together([said('a', WAITING), said('b', 'APPROVED')], ['a'])).toBe('APPROVED');
    expect(together([said('a', 'REJECTED')], ['a'])).toBeNull();
    expect(together([said('a', 'APPROVED')], ['a'])).toBe('APPROVED');
  });
  it('leaves the number of reviewers of a workflow step to that step', () => {
    expect(together([said('a', 'APPROVED', { approvalStageId: 's' }), said('b', WAITING, { approvalStageId: 's' })])).toBe('APPROVED');
  });
  it('reads requests from before each client was asked separately', () => {
    expect(together([said(null, WAITING)])).toBe(WAITING);
    expect(together([said(null, 'REJECTED'), said(null, 'APPROVED')])).toBe('APPROVED');
    expect(together([said(null, 'REJECTED', { reviewedByUserId: 'user-of-a' }), said('a', 'APPROVED')])).toBe('APPROVED');
    expect(together([said(null, 'REJECTED', { reviewedByUserId: 'user-of-a' }), said('b', 'APPROVED')])).toBe('REJECTED');
  });
});
