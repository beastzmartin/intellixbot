/**
 * Scope-isolated persistent offline AI draft store.
 *
 * Allows users to capture task instructions or transcripts while offline
 * without transmitting data automatically on reconnect. Cleared cleanly on
 * logout/lock via clearAllOfflineCache().
 */

import {generateUuidV4, getPersistentStorage} from '../../../infrastructure/offline';
import type {ConfirmedScope} from '../../workspaces/types';

export const AI_DRAFT_PREFIX = '@atmp/ai_drafts/v1/';

export interface OfflineAiDraft {
  readonly id: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly instruction: string;
  readonly audioFileName?: string | undefined;
  readonly updatedAt: string;
}

function keyForScope(scope: ConfirmedScope): string {
  return `${AI_DRAFT_PREFIX}${scope.accountId}/${scope.workspaceId}`;
}

export async function loadAiDrafts(scope: ConfirmedScope): Promise<OfflineAiDraft[]> {
  const raw = await getPersistentStorage().getItem(keyForScope(scope));
  if (raw == null) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as ReadonlyArray<OfflineAiDraft>;
    return parsed.filter(
      d => d.accountId === scope.accountId && d.workspaceId === scope.workspaceId,
    );
  } catch {
    return [];
  }
}

export async function saveAiDraft(
  scope: ConfirmedScope,
  input: {id?: string | undefined; instruction: string; audioFileName?: string | undefined},
): Promise<OfflineAiDraft> {
  const existing = await loadAiDrafts(scope);
  const entry: OfflineAiDraft = {
    id: input.id ?? generateUuidV4(),
    accountId: scope.accountId,
    workspaceId: scope.workspaceId,
    instruction: input.instruction,
    ...(input.audioFileName != null ? {audioFileName: input.audioFileName} : {}),
    updatedAt: new Date().toISOString(),
  };
  const next = [entry, ...existing.filter(d => d.id !== entry.id)];
  await getPersistentStorage().setItem(keyForScope(scope), JSON.stringify(next));
  return entry;
}

export async function deleteAiDraft(scope: ConfirmedScope, draftId: string): Promise<void> {
  const existing = await loadAiDrafts(scope);
  const next = existing.filter(d => d.id !== draftId);
  await getPersistentStorage().setItem(keyForScope(scope), JSON.stringify(next));
}
