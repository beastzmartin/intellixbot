import type {
  AuthTicket,
  KnownDevice,
  MfaCredential,
  MfaRecoveryCode,
  OAuthAccount,
  OtpChallenge,
  PasswordCredential,
  SecurityEvent,
  Session,
  User,
  UserAuthMethod,
  WorkspaceAuthPolicy,
} from '@prisma/client';

/**
 * In-memory tables used ONLY in local development / tests while PostgreSQL is unreachable.
 * A single store backs every auth service so one offline account behaves consistently.
 */
export const authDevStore = {
  users: new Map<string, User>(),
  sessions: new Map<string, Session>(),
  challenges: new Map<string, OtpChallenge>(),
  passwords: new Map<string, PasswordCredential>(),
  authMethods: new Map<string, UserAuthMethod>(), // `${userId}:${method}`
  oauthAccounts: new Map<string, OAuthAccount>(),
  mfa: new Map<string, MfaCredential>(), // userId
  recoveryCodes: new Map<string, MfaRecoveryCode>(),
  tickets: new Map<string, AuthTicket>(),
  devices: new Map<string, KnownDevice>(), // `${userId}:${hash}`
  securityEvents: [] as SecurityEvent[],
  workspacePolicies: new Map<string, WorkspaceAuthPolicy>(),
};
