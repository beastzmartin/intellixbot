import { AsyncLocalStorage } from 'async_hooks';

/**
 * Who caused the domain events recorded inside an Automation Studio step. The Studio worker runs each action
 * executor inside `runWithAutomationOrigin`, and `OutboxService.recordEvent` stamps every event recorded during that
 * call (by any module's domain command) with the origin. The runtime uses it to stop feedback loops: an event never
 * starts a new run of the rule that caused it, and every hop increases the chain depth.
 */
export interface AutomationOrigin {
  ruleId: string;
  runId: string;
  /** Depth the caused events carry (the run's depth + 1). */
  chainDepth: number;
  /** Event that started the run, when there was one. */
  causationEventId: string | null;
  /** Rules that led to this run, oldest first (cross-rule cycle detection: A → B → A stops at A) */
  ruleChain?: string[];
}

const storage = new AsyncLocalStorage<AutomationOrigin>();

export function runWithAutomationOrigin<T>(
  origin: AutomationOrigin,
  fn: () => Promise<T>,
): Promise<T> {
  return storage.run(origin, fn);
}

export function currentAutomationOrigin(): AutomationOrigin | undefined {
  return storage.getStore();
}

/** Data keys the outbox adds. Leading underscore: never shown to people, never copied into run variables. */
export function originData(
  origin: AutomationOrigin | undefined,
  data: unknown,
): Record<string, unknown> | null {
  if (!origin) return null;
  const base =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const existing = Number(base._chainDepth);
  return {
    ...base,
    _chainDepth: Math.max(Number.isInteger(existing) ? existing : 0, origin.chainDepth),
    _originRuleId: base._originRuleId ?? origin.ruleId,
    _originRunId: base._originRunId ?? origin.runId,
    _ruleChain: Array.from(new Set([...(Array.isArray(base._ruleChain) ? (base._ruleChain as string[]) : []), ...(origin.ruleChain || []), origin.ruleId])).slice(-10),
    ...(origin.causationEventId && !base._causationEventId
      ? { _causationEventId: origin.causationEventId }
      : {}),
  };
}
