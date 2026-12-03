/**
 * Persistent scope-isolated offline idea draft store.
 *
 * Allows capturing ideas offline and preserving in-progress edits on navigation.
 */

import {generateUuidV4, getPersistentStorage} from '../../../infrastructure/offline';
import type {ConfirmedScope} from '../../workspaces/types';
import type {IdeaPriority, IdeaVisibility} from '../types';

const DRAFT_PREFIX = '@atmp/idea_drafts/v1/';

export interface OfflineIdeaDraft {
  readonly id: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly priority: IdeaPriority;
  readonly visibility: IdeaVisibility;
  readonly tags: ReadonlyArray<string>;
  readonly updatedAt: string;
}

function keyForScope(scope: ConfirmedScope): string {
  return `${DRAFT_PREFIX}${scope.accountId}/${scope.workspaceId}`;
}

export async function loadIdeaDrafts(scope: ConfirmedScope): Promise<OfflineIdeaDraft[]> {
  const raw = await getPersistentStorage().getItem(keyForScope(scope));
  if (raw == null) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as OfflineIdeaDraft[];
    return Array.isArray(parsed)
      ? parsed.filter(d => d.accountId === scope.accountId && d.workspaceId === scope.workspaceId)
      : [];
  } catch {
    return [];
  }
}

export async function saveIdeaDraft(
  scope: ConfirmedScope,
  draft: Omit<OfflineIdeaDraft, 'id' | 'accountId' | 'workspaceId' | 'updatedAt'> & {
    id?: string | undefined;
  },
): Promise<OfflineIdeaDraft> {
  const existing = await loadIdeaDrafts(scope);
  const entry: OfflineIdeaDraft = {
    id: draft.id ?? generateUuidV4(),
    accountId: scope.accountId,
    workspaceId: scope.workspaceId,
    title: draft.title,
    description: draft.description,
    category: draft.category,
    priority: draft.priority,
    visibility: draft.visibility,
    tags: draft.tags,
    updatedAt: new Date().toISOString(),
  };
  const next = [entry, ...existing.filter(d => d.id !== entry.id)];
  await getPersistentStorage().setItem(keyForScope(scope), JSON.stringify(next));
  return entry;
}

export async function deleteIdeaDraft(scope: ConfirmedScope, draftId: string): Promise<void> {
  const existing = await loadIdeaDrafts(scope);
  const next = existing.filter(d => d.id !== draftId);
  await getPersistentStorage().setItem(keyForScope(scope), JSON.stringify(next));
}
