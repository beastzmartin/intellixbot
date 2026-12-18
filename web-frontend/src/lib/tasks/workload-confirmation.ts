/**
 * Workload confirmation for task assignment changes (DEC-457).
 *
 * A CONFIRM workload policy answers `WORKLOAD_CONFIRMATION_REQUIRED`. The person is asked once; only an
 * explicit OK resends with `overrideOverloadWarning: true`. The server re-evaluates on that request, and a
 * BLOCK policy (`WORKLOAD_OVERLOAD_BLOCKED`) is never overridable.
 */
import { ApiError } from '../api/errors';

export const WORKLOAD_CONFIRMATION_REQUIRED = 'WORKLOAD_CONFIRMATION_REQUIRED';

type Confirm = (message: string) => boolean | Promise<boolean>;

const browserConfirm: Confirm = (message) =>
  typeof window !== 'undefined' && typeof window.confirm === 'function'
    ? window.confirm(`${message}\n\nAssign anyway? This is recorded against your name.`)
    : false;

let confirmImpl: Confirm = browserConfirm;

/** Test seam (and the hook for a styled dialog later). */
export function setWorkloadConfirm(fn: Confirm | null): void {
  confirmImpl = fn ?? browserConfirm;
}

export function isWorkloadConfirmationError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === WORKLOAD_CONFIRMATION_REQUIRED;
}

export async function withWorkloadConfirmation<T>(send: (override: boolean) => Promise<T>): Promise<T> {
  try {
    return await send(false);
  } catch (err) {
    if (!isWorkloadConfirmationError(err)) throw err;
    const message = err.detail || 'Someone you chose already has more work than this workspace allows.';
    if (!(await confirmImpl(message))) throw err;
    return send(true);
  }
}
