/**
 * One local leave-application draft per account + workspace + organization.
 *
 * Applying for leave needs a connection (the server checks overlaps and policy),
 * so offline the form is kept here and sent only when the person taps Submit
 * online. The draft is wiped with every other offline record on sign-out and
 * lock (cacheStore.ts WIPE_PREFIXES).
 */

import {getPersistentStorage} from '../../infrastructure/offline/storageAdapter';
import type {ConfirmedScope} from '../workspaces/types';

import {LEAVE_TYPES, type LeaveType} from './api';

const PREFIX = '@atmp/leave_drafts/v1/';

export interface LeaveDraft {
  readonly leaveType: LeaveType | null;
  readonly startDate: string;
  readonly endDate: string;
  readonly reason: string;
  readonly savedAt: number;
}

function key(scope: ConfirmedScope): string {
  return `${PREFIX}${scope.accountId}/${scope.workspaceId}/${scope.organizationId ?? 'personal'}`;
}

export async function loadLeaveDraft(scope: ConfirmedScope): Promise<LeaveDraft | null> {
  const raw = await getPersistentStorage().getItem(key(scope));
  if (raw == null) {
    return null;
  }
  try {
    const d = JSON.parse(raw) as Partial<LeaveDraft>;
    return {
      leaveType: typeof d.leaveType === 'string' && (LEAVE_TYPES as ReadonlyArray<string>).includes(d.leaveType) ? (d.leaveType as LeaveType) : null,
      startDate: typeof d.startDate === 'string' ? d.startDate.slice(0, 10) : '',
      endDate: typeof d.endDate === 'string' ? d.endDate.slice(0, 10) : '',
      reason: typeof d.reason === 'string' ? d.reason.slice(0, 2000) : '',
      savedAt: typeof d.savedAt === 'number' ? d.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveLeaveDraft(scope: ConfirmedScope, draft: Omit<LeaveDraft, 'savedAt'>): Promise<void> {
  const empty = draft.leaveType == null && draft.startDate === '' && draft.endDate === '' && draft.reason.trim() === '';
  if (empty) {
    await clearLeaveDraft(scope);
    return;
  }
  await getPersistentStorage().setItem(key(scope), JSON.stringify({...draft, savedAt: Date.now()}));
}

export async function clearLeaveDraft(scope: ConfirmedScope): Promise<void> {
  await getPersistentStorage().removeItem(key(scope));
}
