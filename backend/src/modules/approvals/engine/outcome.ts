import { Mode } from './definition';

export type SeatStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED' | 'PROOF_REQUESTED' | string;
export type Outcome = 'OPEN' | 'APPROVED' | 'REJECTED';

/**
 * The state of a level from its approvers' answers. Seats that were handed over or became ineligible do not count.
 * ANY_ONE, MIN_COUNT and MAJORITY follow the level's rejection policy: TERMINATE ends on the first rejection,
 * TOLERATE only once enough approvals can no longer be reached.
 */
export function levelOutcome(
  mode: Mode,
  seats: Array<{ status: SeatStatus }>,
  opts: { minApprovals?: number | null; rejectionPolicy?: 'TERMINATE' | 'TOLERATE' } = {},
): Outcome {
  const live = seats.filter((s) => ['PENDING', 'APPROVED', 'REJECTED'].includes(s.status));
  const yes = live.filter((s) => s.status === 'APPROVED').length;
  const no = live.filter((s) => s.status === 'REJECTED').length;
  const total = live.length;
  if (mode === 'FIRST_RESPONSE' || mode === 'SINGLE') return no ? 'REJECTED' : yes ? 'APPROVED' : 'OPEN';
  if (mode === 'EVERYONE') return no ? 'REJECTED' : total > 0 && yes === total ? 'APPROVED' : 'OPEN';
  const needed = mode === 'ANY_ONE' ? 1 : mode === 'MAJORITY' ? Math.floor(total / 2) + 1 : Math.max(1, opts.minApprovals || 1);
  if (yes >= needed) return 'APPROVED';
  if (no && opts.rejectionPolicy !== 'TOLERATE') return 'REJECTED';
  return no && total - no < needed ? 'REJECTED' : 'OPEN';
}
