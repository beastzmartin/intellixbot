/**
 * Session domain types.
 *
 * SessionState is the discriminated union that drives the navigation root.
 * All state transitions go through SessionManager.transition() — no other
 * module mutates session state directly.
 */

export interface AuthenticatedIdentity {
  userId: string;
  phone: string | null;
  currentWorkspaceId: string | null;
  sessionId: string;
}

export type SessionState =
  | {status: 'bootstrapping'}
  | {status: 'signed-out'}
  | {status: 'locked'; identity: AuthenticatedIdentity}
  | {status: 'restoring'}
  | {status: 'ready'; identity: AuthenticatedIdentity}
  | {status: 'offline'; hadSession: boolean}
  | {status: 'phone-verification-required'; identity: AuthenticatedIdentity; pendingPath?: string};

export type SessionChangeListener = (state: SessionState) => void;

export interface AuthSuccessPayload {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  sessionId: string;
  userId: string;
  phone: string | null;
  currentWorkspaceId: string | null;
}

export interface SessionEntryPoints {
  acceptAuthResponse: (payload: AuthSuccessPayload) => Promise<void>;
  subscribeToSessionChanges: (listener: SessionChangeListener) => () => void;
  endSession: (options?: {revokeServer?: boolean}) => Promise<void>;
  getState: () => SessionState;
}
