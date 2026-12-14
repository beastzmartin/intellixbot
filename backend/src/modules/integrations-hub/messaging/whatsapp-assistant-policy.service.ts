import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssistantChannelContext, AssistantDispatchDecision } from './whatsapp-assistant.types';

export const WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface DispatchPolicyEvaluationInput {
  channel: AssistantChannelContext;
  lastInboundAt: Date | null | undefined;
  now?: Date;
  consentOptedOut?: boolean;
  connectionValid?: boolean;
  connectionReason?: string;
  budgetAllowed?: boolean;
  wantsInteractive?: boolean;
  /** Explicit override for tests; defaults to `intellix.assistant.*` config (all false by default). */
  featureFlags?: Partial<AssistantTransportFlags>;
}

export interface AssistantTransportFlags {
  enabled: boolean;
  platformTextEnabled: boolean;
  workspaceTextEnabled: boolean;
  interactiveEnabled: boolean;
  templateFallbackEnabled: boolean;
  sessionSafetyMarginSeconds: number;
  maxTextLength: number;
}

export interface DispatchPolicyEvaluation {
  decision: AssistantDispatchDecision;
  reasonCode: string;
  reason: string;
  windowExpiresAt: Date | null;
  remainingWindowMs: number | null;
}

/**
 * Single authoritative Phase 1 assistant dispatch policy gate.
 * Enforces feature-off kill switches, channel integrity, consent, budget, and the 24-hour
 * customer-service window with safety margin. Never falls back to templates.
 */
@Injectable()
export class WhatsAppAssistantPolicyService {
  constructor(private readonly configService: ConfigService) {}

  getFlags(overrides?: Partial<AssistantTransportFlags>): AssistantTransportFlags {
    const enabled =
      overrides?.enabled ?? this.configService.get<boolean>('intellix.assistant.enabled', false);
    const platformTextEnabled =
      overrides?.platformTextEnabled ??
      this.configService.get<boolean>('intellix.assistant.platformTextEnabled', false);
    const workspaceTextEnabled =
      overrides?.workspaceTextEnabled ??
      this.configService.get<boolean>('intellix.assistant.workspaceTextEnabled', false);
    const interactiveEnabled =
      overrides?.interactiveEnabled ??
      this.configService.get<boolean>('intellix.assistant.interactiveEnabled', false);
    const templateFallbackEnabled =
      overrides?.templateFallbackEnabled ??
      this.configService.get<boolean>('intellix.assistant.templateFallbackEnabled', false);
    const sessionSafetyMarginSeconds =
      overrides?.sessionSafetyMarginSeconds ??
      this.configService.get<number>('intellix.assistant.sessionSafetyMarginSeconds', 60);
    const maxTextLength =
      overrides?.maxTextLength ??
      this.configService.get<number>('intellix.assistant.maxTextLength', 4096);

    return {
      enabled: Boolean(enabled),
      platformTextEnabled: Boolean(platformTextEnabled),
      workspaceTextEnabled: Boolean(workspaceTextEnabled),
      interactiveEnabled: Boolean(interactiveEnabled),
      templateFallbackEnabled: Boolean(templateFallbackEnabled),
      sessionSafetyMarginSeconds: Math.max(0, Number(sessionSafetyMarginSeconds) || 0),
      maxTextLength: Math.min(4096, Math.max(64, Number(maxTextLength) || 4096)),
    };
  }

  /** May this workspace's administrators switch the assistant on? An empty list means nobody, "*" everybody. */
  inRollout(workspaceId: string): boolean {
    const list = this.pilotWorkspaceIds();
    return list.includes('*') || list.includes(workspaceId.toLowerCase());
  }

  /** The platform number members write to. It may differ from the one that sends login codes and notifications. */
  platformPhoneNumberId(): string {
    return (
      this.configService.get<string>('intellix.assistant.phoneNumberId', '') ||
      this.configService.get<string>('intellix.phoneNumberId', '')
    );
  }

  /** Conversations one server handles at the same time. */
  concurrency(): number {
    return Math.max(
      1,
      Number(this.configService.get<number>('intellix.assistant.concurrency', 4)) || 4,
    );
  }

  messagesPerMinute(): number {
    return Math.max(
      1,
      Number(this.configService.get<number>('intellix.assistant.messagesPerMinute', 10)) || 10,
    );
  }

  pilotWorkspaceIds(): string[] {
    return this.configService.get<string[]>('intellix.assistant.pilotWorkspaceIds', []) || [];
  }

  draftingEnabled(): boolean {
    return (
      this.getFlags().enabled &&
      Boolean(this.configService.get<boolean>('intellix.assistant.draftingEnabled', false))
    );
  }

  voiceEnabled(kind: AssistantChannelContext['kind']): boolean {
    const key = kind === 'PLATFORM' ? 'platformVoiceEnabled' : 'workspaceVoiceEnabled';
    return (
      this.getFlags().enabled &&
      Boolean(this.configService.get<boolean>(`intellix.assistant.${key}`, false))
    );
  }

  audioLimits(): { maxSeconds: number; maxBytes: number; extraHosts: string[] } {
    return {
      maxSeconds:
        Number(this.configService.get<number>('intellix.assistant.maxAudioSeconds', 120)) || 120,
      maxBytes:
        Number(this.configService.get<number>('intellix.assistant.maxAudioBytes', 2_097_152)) ||
        2_097_152,
      extraHosts: this.configService.get<string[]>('intellix.assistant.mediaHosts', []) || [],
    };
  }

  evaluateDispatchPolicy(input: DispatchPolicyEvaluationInput): DispatchPolicyEvaluation {
    const flags = this.getFlags(input.featureFlags);
    const now = input.now ?? new Date();

    if (!flags.enabled) {
      return this.suppressed(
        'SUPPRESS_POLICY',
        'ASSISTANT_DISABLED',
        'WhatsApp assistant replies are globally disabled.',
      );
    }

    if (!input.channel?.receiverPhoneId?.trim()) {
      return this.suppressed(
        'SUPPRESS_UNVERIFIED',
        'CHANNEL_UNVERIFIED',
        'Receiving WhatsApp phoneNumberId is missing.',
      );
    }

    if (input.channel.kind === 'PLATFORM') {
      if (!flags.platformTextEnabled) {
        return this.suppressed(
          'SUPPRESS_UNVERIFIED',
          'PLATFORM_TEXT_DISABLED',
          'Platform assistant text transport is disabled or unverified.',
        );
      }
    } else {
      if (!input.channel.connectionId?.trim() || !input.channel.workspaceId?.trim()) {
        return this.suppressed(
          'SUPPRESS_UNVERIFIED',
          'WORKSPACE_CHANNEL_INVALID',
          'Workspace channel context requires connectionId and workspaceId.',
        );
      }
      if (!flags.workspaceTextEnabled) {
        return this.suppressed(
          'SUPPRESS_UNVERIFIED',
          'WORKSPACE_TEXT_DISABLED',
          'Workspace assistant text transport is disabled or unverified.',
        );
      }
    }

    if (input.connectionValid === false) {
      return this.suppressed(
        'SUPPRESS_POLICY',
        'CONNECTION_UNAVAILABLE',
        input.connectionReason || 'Workspace WhatsApp connection is unavailable or revoked.',
      );
    }

    if (input.consentOptedOut) {
      return this.suppressed(
        'SUPPRESS_POLICY',
        'RECIPIENT_OPTED_OUT',
        'Recipient opted out of WhatsApp messages.',
      );
    }

    if (input.budgetAllowed === false) {
      return this.suppressed(
        'SUPPRESS_BUDGET',
        'BUDGET_EXHAUSTED',
        'Assistant messaging budget or allowance is exhausted.',
      );
    }

    const windowCheck = this.evaluateCustomerServiceWindow(
      input.lastInboundAt,
      now,
      flags.sessionSafetyMarginSeconds,
    );
    if (!windowCheck.eligible) {
      return {
        decision: 'SUPPRESS_WINDOW',
        reasonCode: windowCheck.reasonCode,
        reason: windowCheck.reason,
        windowExpiresAt: windowCheck.expiresAt,
        remainingWindowMs: windowCheck.remainingMs,
      };
    }

    const decision: AssistantDispatchDecision =
      input.wantsInteractive && flags.interactiveEnabled ? 'SESSION_INTERACTIVE' : 'SESSION_TEXT';

    return {
      decision,
      reasonCode: 'ELIGIBLE',
      reason: 'Customer-service window, channel, and policy checks passed.',
      windowExpiresAt: windowCheck.expiresAt,
      remainingWindowMs: windowCheck.remainingMs,
    };
  }

  /**
   * Evaluates whether a trusted inbound timestamp is within the 24h customer-service window
   * minus the configured safety margin. Missing or future-invalid timestamps fail closed.
   */
  evaluateCustomerServiceWindow(
    lastInboundAt: Date | null | undefined,
    now: Date = new Date(),
    safetyMarginSeconds = 60,
    maxClockSkewMs = DEFAULT_MAX_CLOCK_SKEW_MS,
  ): {
    eligible: boolean;
    reasonCode: string;
    reason: string;
    expiresAt: Date | null;
    remainingMs: number | null;
  } {
    if (!(lastInboundAt instanceof Date) || Number.isNaN(lastInboundAt.getTime())) {
      return {
        eligible: false,
        reasonCode: 'MISSING_INBOUND_TIMESTAMP',
        reason: 'No trusted inbound user message timestamp is available.',
        expiresAt: null,
        remainingMs: null,
      };
    }

    const inboundMs = lastInboundAt.getTime();
    const nowMs = now.getTime();
    if (inboundMs > nowMs + maxClockSkewMs) {
      return {
        eligible: false,
        reasonCode: 'FUTURE_INBOUND_TIMESTAMP',
        reason: 'Inbound timestamp is beyond allowed clock skew; failing closed.',
        expiresAt: null,
        remainingMs: null,
      };
    }

    const expiresMs = inboundMs + WHATSAPP_CUSTOMER_SERVICE_WINDOW_MS;
    const expiresAt = new Date(expiresMs);
    const remainingMs = expiresMs - nowMs;
    const safetyMarginMs = Math.max(0, safetyMarginSeconds) * 1000;

    if (remainingMs <= 0) {
      return {
        eligible: false,
        reasonCode: 'WINDOW_EXPIRED',
        reason: '24-hour customer-service window has expired.',
        expiresAt,
        remainingMs,
      };
    }

    if (remainingMs <= safetyMarginMs) {
      return {
        eligible: false,
        reasonCode: 'WINDOW_SAFETY_MARGIN_EXCEEDED',
        reason: `Customer-service window is within the ${safetyMarginSeconds}s safety margin.`,
        expiresAt,
        remainingMs,
      };
    }

    return {
      eligible: true,
      reasonCode: 'WINDOW_OPEN',
      reason: 'Within 24-hour customer-service window.',
      expiresAt,
      remainingMs,
    };
  }

  /**
   * Monotonically merges an inbound timestamp so out-of-order events never move the window backwards,
   * and future-invalid timestamps are ignored.
   */
  pickMonotonicInboundTimestamp(
    existing: Date | null | undefined,
    candidate: Date | string | null | undefined,
    now: Date = new Date(),
    maxClockSkewMs = DEFAULT_MAX_CLOCK_SKEW_MS,
  ): Date | null {
    const validExisting =
      existing instanceof Date && !Number.isNaN(existing.getTime()) ? existing : null;
    const parsedCandidate =
      candidate instanceof Date
        ? candidate
        : typeof candidate === 'string' && candidate.trim()
          ? new Date(candidate)
          : null;

    if (
      !parsedCandidate ||
      Number.isNaN(parsedCandidate.getTime()) ||
      parsedCandidate.getTime() > now.getTime() + maxClockSkewMs
    ) {
      return validExisting;
    }

    if (!validExisting) return parsedCandidate;
    return parsedCandidate.getTime() > validExisting.getTime() ? parsedCandidate : validExisting;
  }

  /**
   * Template exceptions are strictly separate from free-form session replies and default OFF.
   * Never invoked automatically on window expiry or provider rejection.
   */
  isTemplateExceptionAuthorized(params: {
    explicitlyAuthorized: boolean;
    approvedTemplateName?: string | null;
    featureFlags?: Partial<AssistantTransportFlags>;
  }): boolean {
    const flags = this.getFlags(params.featureFlags);
    return (
      flags.enabled &&
      flags.templateFallbackEnabled &&
      params.explicitlyAuthorized === true &&
      Boolean(params.approvedTemplateName?.trim())
    );
  }

  private suppressed(
    decision: Exclude<AssistantDispatchDecision, 'SESSION_TEXT' | 'SESSION_INTERACTIVE'>,
    reasonCode: string,
    reason: string,
  ): DispatchPolicyEvaluation {
    return {
      decision,
      reasonCode,
      reason,
      windowExpiresAt: null,
      remainingWindowMs: null,
    };
  }
}
