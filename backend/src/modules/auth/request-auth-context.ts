import { AsyncLocalStorage } from 'async_hooks';
import type { Session, User } from '@prisma/client';

export interface RequestAuthState {
  user?: User;
  session?: Session;
  /** Workspace the request acts in, when the route names one. */
  workspaceId?: string;
}

/**
 * Carries the authenticated session through one request so authorization checks deep in the
 * service layer can evaluate per-workspace sign-in policies without changing every signature.
 */
const storage = new AsyncLocalStorage<RequestAuthState>();

export const requestAuthContext = {
  run<T>(state: RequestAuthState, fn: () => T): T {
    return storage.run(state, fn);
  },
  current(): RequestAuthState | undefined {
    return storage.getStore();
  },
  /** Session of the current request, but only when it belongs to the actor being authorized. */
  forActor(userId: string): { user: User; session: Session } | null {
    const s = storage.getStore();
    return s?.user && s.session && s.user.id === userId
      ? { user: s.user, session: s.session }
      : null;
  },
};
