import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../core/cache/redis.service';
import { randomToken } from '../core/hub-util';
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

/**
 * Short-lived conversation state in Redis. Keys name the receiving number and the account, never a phone number,
 * so the same person has separate sessions on the platform number and on each workspace's number.
 */
@Injectable()
export class WhatsAppSessionService {
  constructor(private readonly redis: RedisService) {}

  private key(
    kind: 'selection' | 'recent',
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
