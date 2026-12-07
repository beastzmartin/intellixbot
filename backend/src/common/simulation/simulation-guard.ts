import { AsyncLocalStorage } from 'async_hooks';

/**
 * Execution boundary for Automation Studio Testing Studio (Part 7, DEC-253). Code that runs inside `runSimulated`
 * may read, but every boundary that would change the world (outbox events, wallet reservations and usage, the
 * automation worker, notification dispatch) calls `assertNotSimulated` and throws. A simulation bug therefore fails
 * loudly instead of sending, charging or queueing anything.
 */
const store = new AsyncLocalStorage<{ simulation: true }>();

export class SimulationSideEffectError extends Error {
  readonly code = 'SIMULATION_SIDE_EFFECT_BLOCKED';
  constructor(readonly boundary: string) {
    super(`A simulation tried to cross the ${boundary} boundary; it was blocked.`);
  }
}

export function runSimulated<T>(fn: () => Promise<T>): Promise<T> {
  return store.run({ simulation: true }, fn);
}

export const isSimulated = (): boolean => store.getStore()?.simulation === true;

export function assertNotSimulated(boundary: string): void {
  if (isSimulated()) throw new SimulationSideEffectError(boundary);
}
