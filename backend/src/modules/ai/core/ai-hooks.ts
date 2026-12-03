import type { Prisma } from '@prisma/client';
import type { AiErrorCode } from './ai-errors';
import type { AiModelKind } from './ai.constants';

/**
 * Extension points the AI Management & Control Center plugs into the engine and ledger. The engine works without
 * them (tests, other apps); with them it applies feature policies, per-feature routes, switched-off models,
 * quotas, credits and diagnostics.
 */
export const AI_CONTROL_HOOKS = Symbol('AI_CONTROL_HOOKS');

export interface AiRouteHint {
  primaryModel: string | null;
  fallbackModels: string[];
  /** Models picked by the routing profile when no primary is set (cheapest first for ECONOMY). */
  profileModels: string[];
  maxOutputTokens: number | null;
  /** Ceilings in USD per million tokens. */
  maxPromptPerMillion: number | null;
  maxOutputPerMillion: number | null;
  sort: 'price' | 'throughput' | 'latency' | null;
  providerOnly: string[];
  providerIgnore: string[];
  /** Per-feature generation settings; null keeps the caller's or the platform's value. */
  temperature: number | null;
  reasoningEffort: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | null;
  timeoutMs: number | null;
  maxRetries: number | null;
}

export interface AiReserveHookInput {
  workspaceId: string | null;
  userId: string | null;
  feature: string;
  keySource: 'PLATFORM' | 'WORKSPACE';
  estimatedCostNanos: bigint;
  estimatedAudioSeconds: number;
}

export interface AiControlHooks {
  /** null when allowed, else the refusal. Never throws for a missing policy. */
  checkFeature(
    actor: { userId: string; workspaceId: string },
    feature: string,
  ): Promise<[AiErrorCode, string] | null>;
  route(feature: string, kind: AiModelKind): Promise<AiRouteHint | null>;
  /** Models an administrator switched off. */
  disabledModels(): Promise<Set<string>>;
  /** Runs inside the reservation transaction, after the workspace lock is taken. Throws AiException to refuse. */
  reserveChecks(tx: Prisma.TransactionClient, input: AiReserveHookInput): Promise<void>;
  /** A reservation was refused (budget, daily cap, quota, credits): alerts. Must not throw. */
  refused(workspaceId: string, code: string, detail: Record<string, unknown>): Promise<void>;
  /** After a request row is completed: credit debit, alerts. Must not throw. */
  settle(requestId: string): Promise<void>;
  /** After a successful call: optional redacted previews, only when privacy settings allow. Must not throw. */
  capture(
    requestId: string,
    workspaceId: string | null,
    input: string,
    output: string,
  ): Promise<void>;
}
