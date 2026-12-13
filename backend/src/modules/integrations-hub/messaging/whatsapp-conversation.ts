import { HubJobsService } from '../core/hub-jobs.service';
import { sha256 } from '../core/hub-util';
import { WHATSAPP_INBOUND_JOB } from './whatsapp-assistant.types';

/** One person talking to one receiving number. Messages inside a conversation are handled one at a time. */
export interface ConversationKey {
  connectionId: string | null;
  phoneNumberId: string;
  fromPhone: string;
}

/** Opaque, so phone numbers never appear in job keys or lock names. */
export function conversationId(c: ConversationKey): string {
  return sha256(`${c.connectionId || 'platform'}|${c.phoneNumberId}|${c.fromPhone}`).slice(0, 40);
}

export async function enqueueConversation(
  jobs: HubJobsService,
  c: ConversationKey,
  delayMs = 0,
): Promise<void> {
  const id = conversationId(c);
  await jobs.enqueue({
    kind: WHATSAPP_INBOUND_JOB,
    connectionId: c.connectionId,
    dedupeKey: `wa-inbound:${id}`,
    payload: { ...c },
    delayMs,
    maxAttempts: 4,
  });
}
