import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../core/cache/redis.service';
import { randomToken } from '../core/hub-util';
import { AssistantLanguage, isLanguage } from './whatsapp-assistant-language';
import type { TaskFilter } from './whatsapp-assistant-router';
import { AssistantChannelContext } from './whatsapp-assistant.types';

export const SELECTION_TTL_SECONDS = 10 * 60;
export const RECENT_WORKSPACE_TTL_SECONDS = 24 * 3600;

/** A numbered list this person was shown. The ids are kept here, so "2" means what it meant when it was sent. */
export interface WorkspaceSelection {
  state: 'SELECT_WORKSPACE';
  selectionId: string;
  workspaceIds: string[];
  /** Messages waiting for the answer, oldest first; empty when the person only asked to switch. */
  pendingEventIds: string[];
  /** Provider time of the message that caused the question. Older answers are not answers to it. */
  askedAt: number;
  expiresAt: number;
}

export const CONTEXT_TTL_SECONDS = 30 * 60;
const AWAITING_TTL_SECONDS = 15 * 60;
const LANGUAGE_TTL_SECONDS = 30 * 24 * 3600;

/** The numbered list shown last: a bare "2" picks the second id. It is gone once something else is asked. */
export interface ShownOptions {
  ids: string[];
  shownAt: number;
}

/** What the next free text is for, after "Create task", "Capture idea" or "Edit details". */
export type Awaiting = { for: 'TASK' | 'IDEA' } | { for: 'EDIT'; code: string };

/** Tasks shown in one list. Buttons carry the list id and a position, never a database id. */
export interface TaskReferences {
  id: string;
  workspaceId: string;
  filter: TaskFilter | null;
  offset: number;
  taskIds: string[];
}

/**
 * Short-lived conversation state in Redis. Keys name the receiving number and the account, never a phone number,
 * so the same person has separate sessions on the platform number and on each workspace's number.
 */
@Injectable()
export class WhatsAppSessionService {
  constructor(private readonly redis: RedisService) {}

  private key(
    kind: 'selection' | 'recent' | 'options' | 'awaiting' | 'tasks' | 'language' | 'greeted',
    channel: AssistantChannelContext,
    userId: string,
  ): string {
    const scope =
      channel.kind === 'PLATFORM'
        ? `platform:${channel.receiverPhoneId}`
        : `conn:${channel.connectionId}`;
    return `wa:assistant:${kind}:${scope}:${userId}`;
  }

  async startSelection(
    channel: AssistantChannelContext,
    userId: string,
    input: {
      workspaceIds: string[];
      pendingEventIds: string[];
      askedAt: Date;
      selectionId?: string;
    },
    now = Date.now(),
  ): Promise<WorkspaceSelection> {
    const s: WorkspaceSelection = {
      state: 'SELECT_WORKSPACE',
      selectionId: input.selectionId ?? randomToken(9),
      workspaceIds: input.workspaceIds,
      pendingEventIds: input.pendingEventIds,
      askedAt: input.askedAt.getTime(),
      expiresAt: now + SELECTION_TTL_SECONDS * 1000,
    };
    await this.write(
      this.key('selection', channel, userId),
      JSON.stringify(s),
      SELECTION_TTL_SECONDS,
    );
    return s;
  }

  async selection(
    channel: AssistantChannelContext,
    userId: string,
    now = Date.now(),
  ): Promise<WorkspaceSelection | null> {
    const raw = await this.read(this.key('selection', channel, userId));
    if (!raw) return null;
    try {
      const s = JSON.parse(raw) as WorkspaceSelection;
      return s.state === 'SELECT_WORKSPACE' && Array.isArray(s.workspaceIds) && s.expiresAt > now
        ? s
        : null;
    } catch {
      return null;
    }
  }

  async clearSelection(channel: AssistantChannelContext, userId: string): Promise<void> {
    await this.client().del(this.key('selection', channel, userId));
  }

  async rememberWorkspace(
    channel: AssistantChannelContext,
    userId: string,
    workspaceId: string,
  ): Promise<void> {
    await this.write(
      this.key('recent', channel, userId),
      workspaceId,
      RECENT_WORKSPACE_TTL_SECONDS,
    );
  }

  /** Only a hint: callers check it against the person's current workspaces before use. */
  recentWorkspace(channel: AssistantChannelContext, userId: string): Promise<string | null> {
    return this.read(this.key('recent', channel, userId));
  }

  async forgetWorkspace(channel: AssistantChannelContext, userId: string): Promise<void> {
    await this.client().del(this.key('recent', channel, userId));
  }

  // ---- what a short answer refers to -------------------------------------------------------------------------------

  async showOptions(c: AssistantChannelContext, userId: string, ids: string[]): Promise<void> {
    await this.write(
      this.key('options', c, userId),
      JSON.stringify({ ids, shownAt: Date.now() } satisfies ShownOptions),
      CONTEXT_TTL_SECONDS,
    );
  }
  shownOptions(c: AssistantChannelContext, userId: string): Promise<ShownOptions | null> {
    return this.json<ShownOptions>(this.key('options', c, userId));
  }
  async clearOptions(c: AssistantChannelContext, userId: string): Promise<void> {
    await this.client().del(this.key('options', c, userId));
  }

  async await(c: AssistantChannelContext, userId: string, what: Awaiting): Promise<void> {
    await this.write(this.key('awaiting', c, userId), JSON.stringify(what), AWAITING_TTL_SECONDS);
  }
  awaiting(c: AssistantChannelContext, userId: string): Promise<Awaiting | null> {
    return this.json<Awaiting>(this.key('awaiting', c, userId));
  }
  async stopAwaiting(c: AssistantChannelContext, userId: string): Promise<void> {
    await this.client().del(this.key('awaiting', c, userId));
  }

  /** Keeps the list under its own id for its buttons, and as the latest one for "the first task". */
  async rememberTasks(
    c: AssistantChannelContext,
    userId: string,
    list: Omit<TaskReferences, 'id'>,
  ): Promise<string> {
    const refs: TaskReferences = { ...list, id: randomToken(9) };
    const value = JSON.stringify(refs);
    await this.write(`${this.key('tasks', c, userId)}:${refs.id}`, value, CONTEXT_TTL_SECONDS);
    await this.write(this.key('tasks', c, userId), value, CONTEXT_TTL_SECONDS);
    return refs.id;
  }
  tasks(c: AssistantChannelContext, userId: string, id?: string): Promise<TaskReferences | null> {
    return this.json<TaskReferences>(`${this.key('tasks', c, userId)}${id ? `:${id}` : ''}`);
  }

  async setLanguage(
    c: AssistantChannelContext,
    userId: string,
    language: AssistantLanguage,
  ): Promise<void> {
    await this.write(this.key('language', c, userId), language, LANGUAGE_TTL_SECONDS);
  }
  async language(c: AssistantChannelContext, userId: string): Promise<AssistantLanguage | null> {
    const v = await this.read(this.key('language', c, userId));
    return isLanguage(v) ? v : null;
  }

  /** True once per half hour, so a conversation is greeted once. */
  async firstGreeting(c: AssistantChannelContext, userId: string): Promise<boolean> {
    const key = this.key('greeted', c, userId);
    const before = await this.read(key);
    await this.write(key, '1', CONTEXT_TTL_SECONDS);
    return before === null;
  }

  private async json<T>(key: string): Promise<T | null> {
    const raw = await this.read(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  // RedisService.get/set swallow errors. Here an outage must not look like "no session": the event is retried.
  private client() {
    const c = this.redis.getClient();
    if (!c) throw new Error('Redis is not available.');
    return c;
  }

  private read(key: string): Promise<string | null> {
    return this.client().get(key);
  }

  private async write(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client().set(key, value, 'EX', ttlSeconds);
  }
}
