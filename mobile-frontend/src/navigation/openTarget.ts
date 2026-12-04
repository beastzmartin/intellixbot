/**
 * Repo units 13–14 — one way to open an in-app destination from the inbox,
 * search, My Work or a push tap, using the same router as deep links
 * (TenantNavigator registers it).
 *
 * A destination in another workspace is never opened silently: the caller
 * asks first, then `switchThenOpen` stores the target, switches, and the
 * remounted tenant tree consumes it only if the confirmed workspace matches.
 */

import type {DeepLinkTarget} from '../infrastructure/deep-linking';

type Handler = (target: DeepLinkTarget) => void;

let handler: Handler | null = null;
let pending: {target: DeepLinkTarget; workspaceId: string} | null = null;

export function setTargetHandler(h: Handler): () => void {
  handler = h;
  return () => {
    if (handler === h) {
      handler = null;
    }
  };
}

/** Opens a destination in the current workspace (the router re-checks scope). */
export function openTarget(target: DeepLinkTarget): boolean {
  if (handler == null) {
    return false;
  }
  handler(target);
  return true;
}

export function setPendingTarget(target: DeepLinkTarget, workspaceId: string): void {
  pending = {target, workspaceId};
}

/** Returns the pending target only for the workspace it was meant for, and clears it either way. */
export function consumePendingTarget(workspaceId: string): DeepLinkTarget | null {
  const p = pending;
  pending = null;
  return p != null && p.workspaceId === workspaceId ? p.target : null;
}
