import type { AssistantRoute } from './whatsapp-assistant-router';
import type { Awaiting } from './whatsapp-session.service';

export type AssistantChannelContext =
  | {
      kind: 'PLATFORM';
      receiverPhoneId: string;
    }
  | {
      kind: 'WORKSPACE';
      receiverPhoneId: string;
      connectionId: string;
      workspaceId: string;
    };

export type AssistantDispatchDecision =
  | 'SESSION_TEXT'
  | 'SESSION_INTERACTIVE'
  | 'SUPPRESS_WINDOW'
  | 'SUPPRESS_BUDGET'
  | 'SUPPRESS_UNVERIFIED'
  | 'SUPPRESS_POLICY';

export type AssistantReplyPurpose =
  'WORKSPACE_PROMPT' | 'DRAFT_PREVIEW' | 'CLARIFY' | 'ACTION_RESULT' | 'STATUS' | 'HELP' | 'ERROR';

export interface AssistantInteractivePayload {
  /** LINK is one button that opens a web page; it has no options. */
  kind: 'BUTTONS' | 'LIST' | 'LINK';
  /** A first line in *bold* becomes the header of the message. */
  bodyText: string;
  /** The small grey line under the body. */
  footer?: string;
  /** Label that opens a LIST, and of BUTTONS whose body is so long that only a list can carry it. */
  listButton?: string;
  link?: { title: string; url: string };
  /** Rows with the same `section` stand together under that title. */
  options: Array<{ id: string; title: string; description?: string; section?: string }>;
}

export interface AssistantOutboundIntent {
  /** Unique logical key for idempotent reply suppression (e.g. `${eventId}:${purpose}:${channelKey}`). */
  logicalReplyKey: string;
  channel: AssistantChannelContext;
  toPhone: string;
  purpose: AssistantReplyPurpose;
  text: string;
  /** Optional interactive payload; falls back to `text` (`SESSION_TEXT`) when unverified/disabled. */
  interactive?: AssistantInteractivePayload;
  /** Trusted inbound message timestamp from authenticated webhook payload (never ingestion/receipt time). */
  inboundTimestamp?: Date | string | null;
  workspaceId?: string | null;
  userId?: string | null;
  correlationId?: string;
  previewUrl?: boolean;
  /** Provider id of the message this answers; shown as a quote where interactive messages are enabled. */
  contextMessageId?: string;
  /** Optional FinOps/budget gate outcome supplied by caller or Phase 4 metering. */
  budgetAllowed?: boolean;
  /** Optional override for deterministic testing of delayed dispatch clocks. */
  now?: Date;
}

export type AssistantReplyStatus =
  | 'ACCEPTED'
  | 'SUPPRESSED'
  | 'DUPLICATE_SUPPRESSED'
  | 'REJECTED'
  | 'UNKNOWN'
  | 'CONFIGURATION_ERROR';

export interface AssistantSendOutcome {
  sent: boolean;
  status: AssistantReplyStatus;
  dispatchDecision: AssistantDispatchDecision;
  logicalReplyKey: string;
  providerMessageId?: string;
  errorCode?: string;
  errorMessage?: string;
  /** Always 0 for normal assistant replies; templates are never used as automatic fallback. */
  templateCount: 0;
}

export interface Phase2ReplyTransport {
  recordTrustedInboundTimestamp(
    channel: AssistantChannelContext,
    senderPhone: string,
    inboundTimestamp: Date,
    now?: Date,
  ): Promise<Date | null>;
  getLastTrustedInboundTimestamp(
    channel: AssistantChannelContext,
    senderPhone: string,
  ): Promise<Date | null>;
  sendReply(intent: AssistantOutboundIntent): Promise<AssistantSendOutcome>;
}

/** How a webhook request proved where it came from. */
export type InboundAuthenticity = 'SIGNED' | 'URL_KEY' | 'UNSIGNED';

/** Only these may identify a sender. An UNSIGNED request can claim to come from any phone number. */
export const TRUSTED_AUTHENTICITY = ['SIGNED', 'URL_KEY'] as const;

export const WHATSAPP_INBOUND_JOB = 'WHATSAPP_INBOUND_PROCESS';

export interface AssistantCapabilities {
  createTask: boolean;
  createIdea: boolean;
}

/** One authorized, normalized message. Text and voice produce the same shape. */
export interface AssistantInput {
  eventId: string;
  providerMessageId: string;
  channel: AssistantChannelContext;
  actorUserId: string;
  workspaceId: string;
  workspaceName: string;
  capabilities: AssistantCapabilities;
  kind: 'TEXT' | 'VOICE' | 'INTERACTIVE';
  /** What the person asked for, when they said so ("task ...", "idea ..."). */
  intentHint: 'TASK' | 'IDEA' | null;
  /** Deterministic command, if the message was one that needs draft state. ACK is "ok" or "thanks". */
  command:
    'RESUME' | 'STATUS' | 'CONFIRM' | 'CANCEL' | 'NUMBER' | 'EDIT' | 'TO_TASK' | 'ACK' | null;
  /** The draft code the person typed with the command, e.g. "K7P4". */
  code: string | null;
  number: number | null;
  /** The message without its command word; for EDIT, the change that was asked for. */
  text: string;
  replyId?: string;
  occurredAt: string;
  sourceMediaId?: string;
}

export interface AssistantReplyDraft {
  purpose: AssistantReplyPurpose;
  text: string;
  interactive?: AssistantInteractivePayload;
  /** The text numbers the options, so a bare number picks one of them. */
  numbered?: boolean;
  /** What the next free text is for. */
  awaits?: Awaiting;
  /** The workspace this answer is about, and that pays for it, when it is not the current one. */
  workspaceId?: string;
}

/** `delegate`: the message turned out to ask for something the conversation answers itself. */
export type AssistantHandlerResult = AssistantReplyDraft | { delegate: AssistantRoute } | null;

/**
 * Drafts, confirms and creates. Used only while drafting is switched on. It re-checks permissions before any write
 * and is idempotent on `eventId`.
 */
export interface AssistantInputHandler {
  handle(input: AssistantInput): Promise<AssistantHandlerResult>;
}

/** Worth another attempt later. The message is a code for operators. */
export class TransientInboundError extends Error {}

export const TRANSIENT_AI_CODES: ReadonlySet<string> = new Set([
  'AI_PROVIDER_RATE_LIMITED',
  'AI_PROVIDER_UNAVAILABLE',
  'AI_MODEL_UNAVAILABLE',
  'AI_TIMEOUT',
  'AI_NETWORK',
  'AI_INVALID_OUTPUT',
  'AI_RATE_LIMITED',
  'AI_CATALOG_UNAVAILABLE',
]);

export const WHATSAPP_ASSISTANT_INPUT_HANDLER = Symbol('WHATSAPP_ASSISTANT_INPUT_HANDLER');
