/**
 * Public API surface for the session module.
 *
 * Part 2 (auth screens) imports acceptAuthResponse and subscribeToSessionChanges.
 * Part 3 (workspace shell) imports getState and subscribeToSessionChanges.
 * Both parts import performProtectedRequest for authenticated API calls.
 */

export {sessionEntryPoints, sessionManager} from './SessionManager';
export {refreshCoordinator} from './RefreshCoordinator';
export type {
  SessionState,
  SessionChangeListener,
  AuthSuccessPayload,
  SessionEntryPoints,
  AuthenticatedIdentity,
} from './types';
