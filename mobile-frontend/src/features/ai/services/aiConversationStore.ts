/**
 * "Ask about my work" conversation history, kept on this device only.
 *
 * The backend Ask endpoint is stateless (it stores no prompt or answer text), so history is local:
 *  - keyed by account AND workspace; a read re-checks both, so switching workspace never shows another
 *    workspace's questions;
 *  - never sent anywhere, never part of team search or analytics;
 *  - pruned after RETENTION_DAYS and capped in size;
 *  - wiped on sign-out / lock with the other per-account caches (cacheStore WIPE_PREFIXES).
 */

import {generateUuidV4, getPersistentStorage} from '../../../infrastructure/offline';
import type {ConfirmedScope} from '../../workspaces/types';

export const AI_CONVERSATION_PREFIX = '@atmp/ai_conversations/v1/';
export const RETENTION_DAYS = 30;
export const MAX_CONVERSATIONS = 50;
export const MAX_MESSAGES = 60;

export type AiMessageRole = 'user' | 'assistant';

export interface AiConversationMessage {
  readonly id: string;
  readonly role: AiMessageRole;
  readonly text: string;
  readonly at: string;
  /** Assistant only: the server's request id, model and lookups, for traceability. */
  readonly requestId?: string | undefined;
  readonly model?: string | null | undefined;
  readonly lookups?: ReadonlyArray<{name: string; status: string}> | undefined;
  /** Assistant only: an error shown in place of an answer (nothing was answered). */
  readonly error?: string | undefined;
}

export interface AiConversation {
  readonly id: string;
  readonly accountId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: ReadonlyArray<AiConversationMessage>;
}

const DAY_MS = 86_400_000;

function keyFor(scope: Pick<ConfirmedScope, 'accountId' | 'workspaceId'>): string {
  return `${AI_CONVERSATION_PREFIX}${scope.accountId}/${scope.workspaceId}`;
}

export function titleFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine || 'New conversation';
}

/** Drops other identities' rows, expired conversations and overflow. Pure; exported for tests. */
export function pruneConversations(
  list: ReadonlyArray<AiConversation>,
  scope: Pick<ConfirmedScope, 'accountId' | 'workspaceId'>,
  now: number = Date.now(),
): AiConversation[] {
  return list
    .filter(c => c.accountId === scope.accountId && c.workspaceId === scope.workspaceId)
    .filter(c => now - new Date(c.updatedAt).getTime() <= RETENTION_DAYS * DAY_MS)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, MAX_CONVERSATIONS)
    .map(c => (c.messages.length > MAX_MESSAGES ? {...c, messages: c.messages.slice(-MAX_MESSAGES)} : c));
}

export async function loadConversations(scope: ConfirmedScope): Promise<AiConversation[]> {
  const raw = await getPersistentStorage().getItem(keyFor(scope));
  if (raw == null) {
    return [];
  }
  try {
    return pruneConversations(JSON.parse(raw) as AiConversation[], scope);
  } catch {
    return [];
  }
}

async function writeAll(scope: ConfirmedScope, list: ReadonlyArray<AiConversation>): Promise<void> {
  await getPersistentStorage().setItem(keyFor(scope), JSON.stringify(pruneConversations(list, scope)));
}

export function newConversation(scope: ConfirmedScope, firstQuestion: string): AiConversation {
  const now = new Date().toISOString();
  return {
    id: generateUuidV4(),
    accountId: scope.accountId,
    workspaceId: scope.workspaceId,
    title: titleFrom(firstQuestion),
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

export async function saveConversation(scope: ConfirmedScope, conversation: AiConversation): Promise<void> {
  if (conversation.accountId !== scope.accountId || conversation.workspaceId !== scope.workspaceId) {
    return; // never write a conversation into another identity's history
  }
  const all = await loadConversations(scope);
  await writeAll(scope, [{...conversation, updatedAt: new Date().toISOString()}, ...all.filter(c => c.id !== conversation.id)]);
}

export async function renameConversation(scope: ConfirmedScope, id: string, title: string): Promise<void> {
  const all = await loadConversations(scope);
  const trimmed = title.trim().slice(0, 80);
  if (trimmed === '') {
    return;
  }
  await writeAll(scope, all.map(c => (c.id === id ? {...c, title: trimmed} : c)));
}

export async function deleteConversation(scope: ConfirmedScope, id: string): Promise<void> {
  const all = await loadConversations(scope);
  await writeAll(scope, all.filter(c => c.id !== id));
}

export async function deleteAllConversations(scope: ConfirmedScope): Promise<void> {
  await getPersistentStorage().removeItem(keyFor(scope));
}

export function searchConversations(list: ReadonlyArray<AiConversation>, query: string): AiConversation[] {
  const q = query.trim().toLowerCase();
  if (q === '') {
    return [...list];
  }
  return list.filter(c => c.title.toLowerCase().includes(q) || c.messages.some(m => m.text.toLowerCase().includes(q)));
}

export function makeMessage(role: AiMessageRole, text: string, extra?: Partial<AiConversationMessage>): AiConversationMessage {
  return {id: generateUuidV4(), role, text, at: new Date().toISOString(), ...extra};
}
