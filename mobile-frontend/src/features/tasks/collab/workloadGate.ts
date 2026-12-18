/**
 * Workload confirmation (Mobile Part 4, B4).
 *
 * The server evaluates every assignment against the workspace workload policy. A BLOCK policy refuses
 * outright (`WORKLOAD_OVERLOAD_BLOCKED`, never overridable). A CONFIRM policy answers
 * `WORKLOAD_CONFIRMATION_REQUIRED`; the app then asks the person, and only on an explicit "Assign anyway"
 * repeats the request with `overrideOverloadWarning: true`. The server re-evaluates on that request too.
 */

import {Alert} from 'react-native';

export const WORKLOAD_CONFIRMATION_REQUIRED = 'WORKLOAD_CONFIRMATION_REQUIRED';
export const WORKLOAD_OVERLOAD_BLOCKED = 'WORKLOAD_OVERLOAD_BLOCKED';

export function needsWorkloadConfirmation(code: string | null | undefined): boolean {
  return code === WORKLOAD_CONFIRMATION_REQUIRED;
}

type Confirm = (message: string) => Promise<boolean>;

const alertConfirm: Confirm = message =>
  new Promise(resolve => {
    Alert.alert(
      'Over the workload limit',
      `${message}\n\nAssign anyway? This is recorded against your name.`,
      [
        {text: 'Cancel', style: 'cancel', onPress: () => resolve(false)},
        {text: 'Assign anyway', style: 'destructive', onPress: () => resolve(true)},
      ],
      {cancelable: true, onDismiss: () => resolve(false)},
    );
  });

let confirmImpl: Confirm = alertConfirm;

export function confirmWorkloadOverride(message: string | null | undefined): Promise<boolean> {
  return confirmImpl(message != null && message.trim() !== '' ? message : 'Someone you chose already has more work than this workspace allows.');
}

/** Test seam. */
export function setWorkloadConfirm(fn: Confirm | null): void {
  confirmImpl = fn ?? alertConfirm;
}

interface WriteLike {
  readonly result: {readonly ok: boolean; readonly problem?: {readonly code?: string | undefined; readonly detail?: string | undefined}};
}

/**
 * Sends once without the override; when the server asks for workload confirmation and the person agrees,
 * sends again with it. Any other answer (including a BLOCK) is returned unchanged.
 */
export async function withWorkloadConfirmation<T extends WriteLike>(send: (override: boolean) => Promise<T>): Promise<T> {
  const first = await send(false);
  const r = first.result;
  if (!r.ok && needsWorkloadConfirmation(r.problem?.code) && (await confirmWorkloadOverride(r.problem?.detail))) {
    return send(true);
  }
  return first;
}
