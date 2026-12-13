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
  | 'WORKSPACE_PROMPT'
  | 'DRAFT_PREVIEW'
  | 'CLARIFY'
  | 'ACTION_RESULT'
  | 'STATUS'
  | 'HELP'
  | 'ERROR';

export interface AssistantInteractivePayload {
  kind: 'BUTTONS' | 'LIST';
  bodyText: string;
  options: Array<{ id: string; title: string; description?: string }>;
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
