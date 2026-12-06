import { Injectable } from '@nestjs/common';
import { capabilityId } from '../foundation/capability-registry';
import { JsonObject } from '../foundation/workflow-definition';

/** Injectable time source. Production uses the system clock; tests drive a controlled clock. */
export const AUTOMATION_CLOCK = Symbol('AUTOMATION_CLOCK');
export interface Clock {
  now(): Date;
}
export const systemClock: Clock = { now: () => new Date() };

export interface StepContext {
  workspaceId: string;
  runId: string;
  stepId: string;
  nodeId: string;
  /** Idempotency identity of this logical operation. Stable across retries, restarts and workers. */
  operationKey: string;
  principalId: string;
  resource: { type: string; id: string } | null;
  /** Node configuration with variables resolved. */
  input: JsonObject;
  chainDepth: number;
  attempt: number;
  now: Date;
}

export interface StepResult {
  output?: JsonObject;
  /** Exit to take; `next` when absent. */
  port?: string;
  /** Units actually used, for settlement. Defaults to the quoted quantity. */
  usageQuantity?: number;
  providerOperationId?: string;
}

/** A definite failure: the provider did not perform the operation (or reports what it charged anyway). */
export class StepFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    /** Units the provider charged although the operation failed (incurred cost). */
    readonly incurredQuantity = 0,
  ) {
    super(message);
  }
}

/** The provider may have performed the operation; the acknowledgement was lost. Never blindly re-sent. */
export class OutcomeUnknownError extends Error {
  constructor(message = 'The provider outcome is unknown.') {
    super(message);
  }
}

export type OutcomeLookup =
  | { state: 'SUCCEEDED'; result: StepResult }
  | { state: 'FAILED'; code: string }
  | { state: 'UNKNOWN' };

export interface StepExecutor {
  execute(ctx: StepContext): Promise<StepResult>;
  /** Asks the provider what happened to `ctx.operationKey`. */
  lookupOutcome?(ctx: StepContext): Promise<OutcomeLookup>;
  /** True when re-sending with the same operation key cannot repeat the effect. */
  idempotentRetry: boolean;
  /** Units to quote before dispatch (default 1). */
  quantity?(ctx: StepContext): number;
}

/** Executors keyed by capability key@version. Lives next to the capability registry, filled by owning modules. */
@Injectable()
export class AutomationExecutorRegistry {
  private readonly byId = new Map<string, StepExecutor>();

  register(key: string, version: number, executor: StepExecutor): void {
    const id = capabilityId(key, version);
    if (this.byId.has(id)) throw new Error(`Executor for ${id} is already registered.`);
    this.byId.set(id, executor);
  }

  get(key: string, version: number): StepExecutor | undefined {
    return this.byId.get(capabilityId(key, version));
  }
}

/** Runtime bounds. Values are deliberately conservative; see docs/architecture/AUTOMATION_STUDIO_RUNTIME.md. */
export const RUNTIME_LIMITS = {
  maxChainDepth: 5,
  maxFanOut: 10,
  maxActiveRunsPerWorkspace: 1000,
  maxActiveRunsPerRule: 200,
  defaultRunSeconds: 7 * 86400,
  maxRunSeconds: 30 * 86400,
  claimLeaseMs: 60_000,
  claimBatch: 20,
  defaultMaxAttempts: 3,
  backoffBaseMs: 2_000,
  backoffCapMs: 300_000,
  holdSeconds: 3_600,
  pausedRunExpirySeconds: 7 * 86400,
  maxSubworkflowDepth: 3,
  /** A hold under review lives this long after the review starts (the review, not a timer, settles it). */
  reviewHoldSeconds: 90 * 86400,
} as const;
