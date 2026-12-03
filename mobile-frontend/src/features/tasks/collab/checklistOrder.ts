/**
 * Checklist ordering and offline replay rules (repo unit 11).
 *
 * The reorder endpoints take the full ordered id list. The server does not
 * check membership (ids outside the checklist are ignored, a partial list can
 * leave duplicate positions), so:
 *  - the app always sends the complete current list of active items;
 *  - a queued reorder is replayed only if the checklist still holds exactly
 *    the same active items; otherwise it is a conflict and the canonical list
 *    is shown;
 *  - a queued toggle is replayed only if the item still exists, is not
 *    archived, and is not already in the wanted state (then it is done).
 */

export function moveId(ids: ReadonlyArray<string>, id: string, direction: 'up' | 'down'): string[] | null {
  const i = ids.indexOf(id);
  const j = direction === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) {
    return null;
  }
  const next = [...ids];
  [next[i], next[j]] = [next[j] as string, next[i] as string];
  return next;
}

export function sameMembers(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const s = new Set(a);
  return b.every(x => s.has(x)) && s.size === new Set(b).size;
}

export type ReplayDecision = 'send' | 'already_done' | 'conflict' | 'gone';

export function decideReorderReplay(queued: ReadonlyArray<string>, currentActive: ReadonlyArray<string> | null): ReplayDecision {
  if (currentActive == null) {
    return 'gone';
  }
  if (!sameMembers(queued, currentActive)) {
    return 'conflict';
  }
  return queued.every((id, i) => currentActive[i] === id) ? 'already_done' : 'send';
}

export function decideToggleReplay(
  wanted: boolean,
  current: {isCompleted: boolean; isArchived?: boolean | null | undefined; approvalRequired?: boolean | null | undefined; proofRequired?: boolean | null | undefined} | null,
): ReplayDecision {
  if (current == null || current.isArchived === true) {
    return 'gone';
  }
  if (current.isCompleted === wanted) {
    return 'already_done';
  }
  // Items that need proof or review cannot be ticked by replay; the person must act on them.
  if (wanted && (current.proofRequired === true || current.approvalRequired === true)) {
    return 'conflict';
  }
  return 'send';
}
