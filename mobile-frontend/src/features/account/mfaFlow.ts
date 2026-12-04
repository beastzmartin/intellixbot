/**
 * Repo unit 15 — authenticator (TOTP) setup as a pure reducer.
 *
 *   off ──begin ok──▶ scan(secret) ──confirm ok──▶ codes(once) ──acknowledge──▶ on
 *   on ──regenerate ok──▶ codes(once) ──acknowledge──▶ on
 *   on ──disable ok──▶ off
 *   any ──leave──▶ server truth (secret and codes are forgotten)
 *
 * The secret and recovery codes exist only inside this state while the
 * screen is open; `leave` drops them and nothing persists them.
 */

export type MfaFlow =
  | {kind: 'off'}
  | {kind: 'scan'; secret: string; otpauthUrl: string}
  | {kind: 'codes'; codes: ReadonlyArray<string>; afterwards: 'on'}
  | {kind: 'on'};

export type MfaEvent =
  | {type: 'began'; secret: string; otpauthUrl: string}
  | {type: 'confirmed'; recoveryCodes: ReadonlyArray<string>}
  | {type: 'regenerated'; recoveryCodes: ReadonlyArray<string>}
  | {type: 'acknowledged'}
  | {type: 'disabled'}
  | {type: 'leave'; serverEnabled: boolean};

export function initialMfa(serverEnabled: boolean): MfaFlow {
  return serverEnabled ? {kind: 'on'} : {kind: 'off'};
}

export function mfaReducer(state: MfaFlow, event: MfaEvent): MfaFlow {
  switch (event.type) {
    case 'began':
      return state.kind === 'off' ? {kind: 'scan', secret: event.secret, otpauthUrl: event.otpauthUrl} : state;
    case 'confirmed':
      return state.kind === 'scan' ? {kind: 'codes', codes: event.recoveryCodes, afterwards: 'on'} : state;
    case 'regenerated':
      return state.kind === 'on' ? {kind: 'codes', codes: event.recoveryCodes, afterwards: 'on'} : state;
    case 'acknowledged':
      return state.kind === 'codes' ? {kind: 'on'} : state;
    case 'disabled':
      return state.kind === 'on' ? {kind: 'off'} : state;
    case 'leave':
      return initialMfa(event.serverEnabled);
  }
}

/** Shows the base32 secret in groups of four for manual entry. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

export const isTotpCode = (v: string): boolean => /^\d{6}$/.test(v.replace(/\s/g, ''));
