import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { LoginMethod, RequestMeta, SecurityEventType, TicketType } from '../auth.constants';
import { AuthRepository } from './auth-repository.service';
import { AuthService, RegistrationRequired } from './auth.service';
import { normalizeEmail } from './identifier.service';
import { LoginResult, LoginService } from './login.service';
import { SecurityEventService } from './security-event.service';

interface GoogleClaims {
  iss: string;
  aud: string;
  azp?: string;
  sub: string;
  exp: number;
  iat: number;
  nonce?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
}

interface Jwk extends crypto.JsonWebKey {
  kid: string;
  alg?: string;
}

export const GOOGLE = 'GOOGLE';

/** Google Sign-In: OpenID Connect Authorization Code flow with PKCE, state, and nonce. */
@Injectable()
export class GoogleOAuthService {
  private readonly logger = new Logger(GoogleOAuthService.name);
  private jwks: { at: number; keys: Jwk[] } | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly repo: AuthRepository,
    private readonly auth: AuthService,
    private readonly login: LoginService,
    private readonly events: SecurityEventService,
  ) {}

  private cfg() {
    return {
      clientId: this.config.get<string>('auth.google.clientId', ''),
      clientSecret: this.config.get<string>('auth.google.clientSecret', ''),
      redirectUri: this.config.get<string>('auth.google.redirectUri', ''),
    };
  }

  isConfigured(): boolean {
    const c = this.cfg();
    return Boolean(c.clientId && c.clientSecret && c.redirectUri);
  }

  private assertConfigured(): void {
    if (!this.isConfigured()) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google sign-in is not set up on this server.',
      });
    }
  }

  async start(params: {
    mode: 'LOGIN' | 'LINK';
    userId?: string;
    sessionId?: string;
    redirect?: string;
  }): Promise<{ authorizationUrl: string; state: string }> {
    this.assertConfigured();
    const { clientId, redirectUri } = this.cfg();
    const verifier = crypto.randomBytes(48).toString('base64url');
    const nonce = crypto.randomBytes(16).toString('base64url');
    const state = await this.repo.issueTicket(TicketType.OAUTH_STATE, {
      userId: params.userId,
      ttlSeconds: 600,
      payload: {
        mode: params.mode,
        verifier,
        nonce,
        redirect: params.redirect || null,
        sessionId: params.sessionId || null,
      },
    });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return { authorizationUrl: url.toString(), state };
  }

  /**
   * Handles the provider callback. `cookieState` binds the flow to the browser that started it.
   */
  async callback(
    input: { code?: string; state?: string; cookieState?: string },
    meta: RequestMeta,
  ): Promise<
    | { kind: 'LOGIN'; result: LoginResult; redirect: string | null }
    | {
        kind: 'REGISTER';
        result: RegistrationRequired;
        displayName: string;
        redirect: string | null;
      }
    | { kind: 'LINKED' }
  > {
    this.assertConfigured();
    const { code, state, cookieState } = input;
    if (
      !code ||
      !state ||
      !cookieState ||
      state.length !== cookieState.length ||
      !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState))
    ) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in could not be verified. Please try again.',
      });
    }
    const ticket = await this.repo.findTicket(TicketType.OAUTH_STATE, state);
    if (!ticket || !(await this.repo.consumeTicket(ticket.id))) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in expired. Please try again.',
      });
    }
    const flow = JSON.parse(ticket.payload || '{}') as {
      mode: 'LOGIN' | 'LINK';
      verifier: string;
      nonce: string;
      redirect: string | null;
    };
    const claims = await this.verifyIdToken(await this.exchange(code, flow.verifier), flow.nonce);

    if (flow.mode === 'LINK') {
      await this.link(ticket.userId as string, claims, meta);
      return { kind: 'LINKED' };
    }

    const linked = await this.repo.findOAuth(GOOGLE, claims.sub);
    if (linked) {
      const user = await this.repo.findUserById(linked.userId);
      if (!user) throw new UnauthorizedException('Account not found.');
      return {
        kind: 'LOGIN',
        result: await this.login.complete(user, LoginMethod.GOOGLE, meta),
        redirect: flow.redirect,
      };
    }
    if (!claims.email || claims.email_verified !== true) {
      throw new BadRequestException({
        code: 'GOOGLE_EMAIL_UNVERIFIED',
        message: 'Your Google account has no verified email address.',
      });
    }
    const email = normalizeEmail(claims.email);
    if (await this.repo.findUserByVerifiedEmail(email)) {
      // Never merge on a matching address alone: the account owner must connect Google explicitly.
      throw new ConflictException({
        code: 'ACCOUNT_EXISTS_LINK_REQUIRED',
        message:
          'An account already uses this email. Sign in with your usual method, then connect Google in Account Settings.',
      });
    }
    const result = await this.auth.registrationRequired(
      { email, oauth: { provider: GOOGLE, providerAccountId: claims.sub } },
      LoginMethod.GOOGLE,
    );
    return { kind: 'REGISTER', result, displayName: claims.name || '', redirect: flow.redirect };
  }

  private async link(userId: string, claims: GoogleClaims, meta: RequestMeta): Promise<void> {
    const owner = await this.repo.findOAuth(GOOGLE, claims.sub);
    if (owner && owner.userId !== userId) {
      throw new ConflictException({
        code: 'GOOGLE_ALREADY_LINKED',
        message: 'This Google account is connected to a different account.',
      });
    }
    if (owner) return;
    if ((await this.repo.listOAuth(userId)).some((a) => a.provider === GOOGLE)) {
      throw new ConflictException({
        code: 'GOOGLE_ALREADY_CONNECTED',
        message: 'Disconnect your current Google account before connecting another.',
      });
    }
    await this.repo.linkOAuth(userId, {
      provider: GOOGLE,
      providerAccountId: claims.sub,
      email: claims.email ? normalizeEmail(claims.email) : null,
    });
    await this.repo.upsertAuthMethod(userId, LoginMethod.GOOGLE, { enabled: true });
    await this.events.record(userId, SecurityEventType.GOOGLE_CONNECTED, meta);
  }

  private async exchange(code: string, verifier: string): Promise<string> {
    const { clientId, clientSecret, redirectUri } = this.cfg();
    try {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => null)) as { id_token?: string } | null;
      if (res.ok && body?.id_token) return body.id_token;
      this.logger.warn(`Google token exchange rejected (HTTP ${res.status}).`);
    } catch (err) {
      this.logger.warn(`Google token exchange failed: ${(err as Error).message}`);
    }
    throw new UnauthorizedException({
      code: 'GOOGLE_SIGN_IN_FAILED',
      message: 'Google could not complete the sign-in. Please try again.',
    });
  }

  private async key(kid: string): Promise<Jwk | undefined> {
    const find = () => this.jwks?.keys.find((k) => k.kid === kid);
    if (this.jwks && Date.now() - this.jwks.at < 3_600_000 && find()) return find();
    const res = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`JWKS HTTP ${res.status}`);
    this.jwks = { at: Date.now(), keys: ((await res.json()) as { keys: Jwk[] }).keys };
    return find();
  }

  async verifyIdToken(idToken: string, nonce: string): Promise<GoogleClaims> {
    const fail = (why: string) => {
      this.logger.warn(`Rejected Google ID token: ${why}`);
      return new UnauthorizedException({
        code: 'GOOGLE_SIGN_IN_FAILED',
        message: 'Google could not complete the sign-in. Please try again.',
      });
    };
    const [h, p, s] = idToken.split('.');
    let claims: GoogleClaims;
    try {
      const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as {
        alg: string;
        kid: string;
      };
      if (header.alg !== 'RS256') throw new Error('unexpected algorithm');
      const jwk = await this.key(header.kid);
      if (!jwk) throw new Error('unknown signing key');
      const ok = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${h}.${p}`),
        crypto.createPublicKey({ key: jwk, format: 'jwk' }),
        Buffer.from(s, 'base64url'),
      );
      if (!ok) throw new Error('bad signature');
      claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as GoogleClaims;
    } catch (err) {
      throw fail((err as Error).message);
    }
    const now = Date.now() / 1000;
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss))
      throw fail('issuer');
    if (claims.aud !== this.cfg().clientId) throw fail('audience');
    if (!(claims.exp > now - 60) || claims.iat > now + 300) throw fail('expired');
    if (claims.nonce !== nonce) throw fail('nonce');
    if (!claims.sub) throw fail('subject');
    return claims;
  }
}
