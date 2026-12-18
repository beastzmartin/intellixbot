import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import {
  ChallengeChannel,
  ChallengePurpose,
  LoginMethod,
  RequestMeta,
  SecurityEventType,
  TicketType,
} from '../auth.constants';
import { PlatformIntegrationsService } from '../../integrations/platform-integrations.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { AuthRepository } from './auth-repository.service';
import { AuthService, RegistrationRequired } from './auth.service';
import { ChallengeResponse, ChallengeService, maskEmail } from './challenge.service';
import { normalizeEmail } from './identifier.service';
import { LoginOptions, LoginResult, LoginService } from './login.service';
import { TokenPair } from './session.service';
import { MfaService } from './mfa.service';
import { PasswordService } from './password.service';
import { PhoneService } from './phone.service';
import { RateLimiterService } from './rate-limiter.service';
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
  picture?: string;
}

interface Jwk extends crypto.JsonWebKey {
  kid: string;
  alg?: string;
}

export const GOOGLE = 'GOOGLE';
const NATIVE_CHALLENGE_TTL_SECONDS = 600;

export interface GoogleLinkRequired {
  kind: 'LINK_REQUIRED';
  errorCode: 'ACCOUNT_EXISTS_LINK_REQUIRED';
  linkToken: string;
  maskedEmail: string;
  maskedPhoneNumber?: string;
  displayName: string | null;
  availableMethods: Array<'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP'>;
  hasMfa: boolean;
  redirect: string | null;
  webUrl?: string | null;
}

export type GoogleCallbackOutcome =
  | { kind: 'LOGIN'; result: LoginResult; redirect: string | null; webUrl?: string | null }
  | {
      kind: 'REGISTER';
      result: RegistrationRequired;
      displayName: string;
      email: string;
      avatarUrl: string | null;
      redirect: string | null;
      webUrl?: string | null;
    }
  | GoogleLinkRequired
  | { kind: 'LINKED'; webUrl?: string | null };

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
    @Optional()
    @Inject(forwardRef(() => PlatformIntegrationsService))
    private readonly platformIntegrations?: PlatformIntegrationsService,
    @Optional() @Inject(PlatformSettingsService) private readonly settings?: PlatformSettingsService,
    @Optional() private readonly passwords?: PasswordService,
    @Optional() private readonly challenges?: ChallengeService,
    @Optional() private readonly mfa?: MfaService,
    @Optional() private readonly phones?: PhoneService,
    @Optional() private readonly limiter?: RateLimiterService,
  ) {}

  private cfg() {
    return {
      clientId: this.config.get<string>('auth.google.clientId', ''),
      clientSecret: this.config.get<string>('auth.google.clientSecret', ''),
      redirectUri: this.config.get<string>('auth.google.redirectUri', ''),
      androidClientId: process.env.GOOGLE_OAUTH_ANDROID_CLIENT_ID || '',
      iosClientId: process.env.GOOGLE_OAUTH_IOS_CLIENT_ID || '',
    };
  }

  private async resolveCfg() {
    const fallback = this.cfg();
    const plat = await this.platformIntegrations
      ?.getInternalProvider('GOOGLE_OAUTH')
      .catch(() => null);
    if (plat && plat.isEnabled && plat.isConfigured) {
      return {
        clientId: String(plat.config.clientId || fallback.clientId || '').trim(),
        clientSecret: String(plat.credentials.clientSecret || fallback.clientSecret || '').trim(),
        redirectUri: String(plat.config.redirectUri || fallback.redirectUri || '').trim(),
        androidClientId: String(plat.config.androidClientId || fallback.androidClientId || '').trim(),
        iosClientId: String(plat.config.iosClientId || fallback.iosClientId || '').trim(),
      };
    }
    return fallback;
  }

  isConfigured(): boolean {
    const c = this.cfg();
    return Boolean(c.clientId && c.clientSecret && c.redirectUri);
  }

  async isConfiguredAsync(): Promise<boolean> {
    const c = await this.resolveCfg();
    return Boolean(c.clientId && c.clientSecret && c.redirectUri);
  }

  private async assertConfiguredAsync(): Promise<ReturnType<GoogleOAuthService['cfg']>> {
    const allowed = await this.settings?.get('auth.methods.googleEnabled').catch(() => true);
    if (allowed === false) {
      throw new ForbiddenException({
        code: 'LOGIN_METHOD_DISABLED_GLOBALLY',
        message: 'Google Sign-In is disabled by platform policy.',
      });
    }
    const c = await this.resolveCfg();
    if (!c.clientId || !c.clientSecret || !c.redirectUri) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google sign-in is not set up on this server.',
      });
    }
    return c;
  }

  async start(params: {
    mode: 'LOGIN' | 'LINK';
    userId?: string;
    sessionId?: string;
    redirect?: string;
    webUrl?: string;
  }): Promise<{ authorizationUrl: string; state: string }> {
    const { clientId, redirectUri } = await this.assertConfiguredAsync();
    const verifier = crypto.randomBytes(48).toString('base64url');
    const nonce = crypto.randomBytes(16).toString('base64url');
    let crossOriginCallback = false;
    if (params.webUrl) {
      try {
        crossOriginCallback = new URL(params.webUrl).origin !== new URL(redirectUri).origin;
      } catch {
        crossOriginCallback = false;
      }
    }
    const state = await this.repo.issueTicket(TicketType.OAUTH_STATE, {
      userId: params.userId,
      ttlSeconds: 600,
      payload: {
        mode: params.mode,
        verifier,
        nonce,
        redirect: params.redirect || null,
        sessionId: params.sessionId || null,
        webUrl: params.webUrl || null,
        crossOriginCallback,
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
  ): Promise<GoogleCallbackOutcome> {
    await this.assertConfiguredAsync();
    const { code, state, cookieState } = input;
    if (!code || !state) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in could not be verified. Please try again.',
      });
    }
    if (
      cookieState !== undefined &&
      (state.length !== cookieState.length ||
        !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState)))
    ) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in could not be verified. Please try again.',
      });
    }
    const ticket = await this.repo.findTicket(TicketType.OAUTH_STATE, state);
    if (!ticket) {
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
      webUrl?: string | null;
      crossOriginCallback?: boolean;
    };
    if (!cookieState && !flow.crossOriginCallback) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in could not be verified. Please try again.',
      });
    }
    if (!(await this.repo.consumeTicket(ticket.id))) {
      throw new BadRequestException({
        code: 'OAUTH_STATE_INVALID',
        message: 'Google sign-in expired. Please try again.',
      });
    }
    const claims = await this.verifyIdToken(await this.exchange(code, flow.verifier), flow.nonce);

    if (flow.mode === 'LINK') {
      await this.link(ticket.userId as string, claims, meta);
      return { kind: 'LINKED', webUrl: flow.webUrl || null };
    }

    const out = await this.resolveLoginOrRegistration(claims, flow.redirect, meta);
    return { ...out, webUrl: flow.webUrl || null };
  }

  async createExchangeCode(userId: string, tokens: TokenPair): Promise<string> {
    return this.repo.issueTicket(TicketType.OAUTH_EXCHANGE, {
      userId,
      ttlSeconds: 60,
      payload: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresInSeconds: tokens.expiresInSeconds,
      },
    });
  }

  async redeemExchangeCode(code: string): Promise<TokenPair> {
    const fail = () =>
      new UnauthorizedException({
        code: 'GOOGLE_SIGN_IN_FAILED',
        message: 'Google sign-in expired. Please try again.',
      });
    const ticket = await this.repo.findTicket(TicketType.OAUTH_EXCHANGE, code);
    if (!ticket || !(await this.repo.consumeTicket(ticket.id))) throw fail();
    const payload = JSON.parse(ticket.payload || '{}') as Partial<TokenPair>;
    if (!payload.accessToken || !payload.refreshToken || !payload.expiresInSeconds) throw fail();
    return {
      accessToken: payload.accessToken,
      refreshToken: payload.refreshToken,
      expiresInSeconds: payload.expiresInSeconds,
    };
  }

  /**
   * PHX-017: starts a native sign-in. The app gives `nonce` to the Google SDK, so Google signs it into the ID
   * token, and keeps `challengeToken` to itself. The nonce is readable inside the ID token; the challenge token
   * is not, so someone who only obtains the ID token cannot sign in with it.
   */
  async startNative(): Promise<{ challengeToken: string; nonce: string; expiresIn: number }> {
    await this.assertNativeAvailable();
    const nonce = crypto.randomBytes(32).toString('base64url');
    const challengeToken = await this.repo.issueTicket(TicketType.OAUTH_NATIVE_NONCE, {
      ttlSeconds: NATIVE_CHALLENGE_TTL_SECONDS,
      payload: { nonce },
    });
    return { challengeToken, nonce, expiresIn: NATIVE_CHALLENGE_TTL_SECONDS };
  }

  private async assertNativeAvailable(): Promise<void> {
    const allowed = await this.settings?.get('auth.methods.googleEnabled').catch(() => true);
    if (allowed === false) {
      throw new ForbiddenException({
        code: 'LOGIN_METHOD_DISABLED_GLOBALLY',
        message: 'Google Sign-In is disabled by platform policy.',
      });
    }
    const cfg = await this.resolveCfg();
    if (!cfg.clientId && !cfg.androidClientId && !cfg.iosClientId) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_NOT_CONFIGURED',
        message: 'Google sign-in is not set up on this server.',
      });
    }
  }

  private nativeChallengeInvalid(): BadRequestException {
    return new BadRequestException({
      code: 'GOOGLE_CHALLENGE_INVALID',
      message: 'Google sign-in expired. Please try again.',
    });
  }

  /**
   * Mobile native Google Sign-In SDK flow (Android / iOS / Web One-Tap) using verified ID token. The token must
   * carry the nonce of the single-use challenge this app requested with startNative().
   */
  async nativeLogin(
    input: {
      idToken: string;
      challengeToken?: string;
      clientPlatform?: string;
      deviceId?: string;
      rememberMe?: boolean;
    },
    meta: RequestMeta,
  ): Promise<GoogleCallbackOutcome> {
    await this.assertNativeAvailable();
    const ticket = input.challengeToken
      ? await this.repo.findTicket(TicketType.OAUTH_NATIVE_NONCE, input.challengeToken)
      : null;
    const nonce = ticket ? (JSON.parse(ticket.payload || '{}') as { nonce?: string }).nonce : null;
    if (!ticket || !nonce) throw this.nativeChallengeInvalid();
    const claims = await this.verifyIdToken(input.idToken, nonce);
    if (!(await this.repo.consumeTicket(ticket.id))) throw this.nativeChallengeInvalid();
    return this.resolveLoginOrRegistration(claims, null, meta, {
      clientPlatform: input.clientPlatform,
      deviceId: input.deviceId,
      rememberMe: input.rememberMe,
    });
  }

  private async resolveLoginOrRegistration(
    claims: GoogleClaims,
    redirect: string | null,
    meta: RequestMeta,
    loginOptions?: LoginOptions,
  ): Promise<GoogleCallbackOutcome> {
    const linked = await this.repo.findOAuth(GOOGLE, claims.sub);
    if (linked) {
      const user = await this.repo.findUserById(linked.userId);
      if (!user) throw new UnauthorizedException('Account not found.');
      this.login.assertAccountActive?.(user);
      const normalizedEmail = claims.email ? normalizeEmail(claims.email) : linked.email;
      await this.repo.updateOAuthProfile?.(user.id, GOOGLE, {
        email: normalizedEmail,
        displayName: claims.name || null,
        avatarUrl: claims.picture || null,
        lastUsedAt: new Date(),
      });
      if ((!user.avatarUrl && claims.picture) || (!user.displayName && claims.name)) {
        await this.repo
          .updateUser?.(user.id, {
            ...(!user.avatarUrl && claims.picture ? { avatarUrl: claims.picture } : {}),
            ...(!user.displayName && claims.name ? { displayName: claims.name } : {}),
          })
          ?.catch?.(() => null);
      }
      return {
        kind: 'LOGIN',
        result: await this.login.complete(
          user,
          LoginMethod.GOOGLE,
          meta,
          ...(loginOptions ? [loginOptions] : []),
        ),
        redirect,
      };
    }

    if (!claims.email || claims.email_verified !== true) {
      throw new BadRequestException({
        code: 'GOOGLE_EMAIL_UNVERIFIED',
        message: 'Your Google account has no verified email address.',
      });
    }
    const email = normalizeEmail(claims.email);
    const existing = await this.repo.findUserByVerifiedEmail(email);
    if (existing && (existing.deletedAt || existing.status !== 'PENDING_ACTIVATION')) {
      this.login.assertAccountActive?.(existing);
      const [pw, mfaEnabled] = await Promise.all([
        this.repo.getPassword?.(existing.id) ?? Promise.resolve(null),
        this.mfa?.isEnabled(existing.id) ?? Promise.resolve(false),
      ]);
      const availableMethods: Array<'PASSWORD' | 'WHATSAPP_OTP' | 'EMAIL_OTP'> = [
        ...(pw ? (['PASSWORD'] as const) : []),
        ...(existing.phoneNumber && existing.phoneVerifiedAt ? (['WHATSAPP_OTP'] as const) : []),
        ...(existing.email && existing.emailVerifiedAt ? (['EMAIL_OTP'] as const) : []),
      ];
      const linkToken = await this.repo.issueTicket(TicketType.OAUTH_LINK_CHALLENGE, {
        userId: existing.id,
        ttlSeconds: 600,
        payload: {
          provider: GOOGLE,
          providerAccountId: claims.sub,
          email,
          displayName: claims.name || null,
          avatarUrl: claims.picture || null,
          redirect,
        },
      });
      return {
        kind: 'LINK_REQUIRED',
        errorCode: 'ACCOUNT_EXISTS_LINK_REQUIRED',
        linkToken,
        maskedEmail: maskEmail(email),
        maskedPhoneNumber:
          existing.phoneNumber && this.phones
            ? this.phones.maskPhoneNumber(existing.phoneNumber)
            : undefined,
        displayName: existing.displayName || claims.name || null,
        availableMethods,
        hasMfa: mfaEnabled,
        redirect,
      };
    }

    const result = await this.auth.registrationRequired(
      {
        email,
        displayName: claims.name || '',
        avatarUrl: claims.picture || null,
        oauth: {
          provider: GOOGLE,
          providerAccountId: claims.sub,
          email,
          displayName: claims.name || null,
          avatarUrl: claims.picture || null,
        },
      },
      LoginMethod.GOOGLE,
    );
    return {
      kind: 'REGISTER',
      result,
      displayName: claims.name || '',
      email,
      avatarUrl: claims.picture || null,
      redirect,
    };
  }

  async sendLinkChallenge(
    input: { linkToken: string; channel: ChallengeChannel },
    meta: RequestMeta,
  ): Promise<ChallengeResponse> {
    if (!this.challenges) {
      throw new ServiceUnavailableException('Verification challenge service unavailable.');
    }
    const ticket = await this.repo.findTicket(TicketType.OAUTH_LINK_CHALLENGE, input.linkToken);
    if (!ticket?.userId) {
      throw new BadRequestException({
        code: 'LINK_SESSION_EXPIRED',
        message: 'Google linking request expired. Please click Continue with Google again.',
      });
    }
    const user = await this.repo.findUserById(ticket.userId);
    if (!user) throw new UnauthorizedException('Account not found.');
    const identifier =
      input.channel === 'EMAIL'
        ? user.emailVerifiedAt && user.email
        : user.phoneVerifiedAt && user.phoneNumber;
    if (!identifier) {
      throw new BadRequestException({
        code: 'CHANNEL_NOT_VERIFIED',
        message: 'That verification method is not available on this account.',
      });
    }
    return this.challenges.issue({
      channel: input.channel,
      identifier,
      purpose: ChallengePurpose.STEP_UP,
      userId: user.id,
      meta,
    });
  }

  async confirmLink(
    input: {
      linkToken: string;
      password?: string;
      challengeId?: string;
      otp?: string;
      mfaCode?: string;
      recoveryCode?: string;
      rememberMe?: boolean;
      clientPlatform?: string;
      deviceId?: string;
    },
    meta: RequestMeta,
  ): Promise<{ result: LoginResult; redirect: string | null }> {
    const expired = () =>
      new BadRequestException({
        code: 'LINK_SESSION_EXPIRED',
        message: 'Google linking request expired. Please click Continue with Google again.',
      });
    const ticket = await this.repo.findTicket(TicketType.OAUTH_LINK_CHALLENGE, input.linkToken);
    if (!ticket?.userId) throw expired();
    await this.limiter?.assertBelow('google-link:fail', ticket.userId, 8);
    if (!(await this.repo.spendTicketAttempt(ticket.id, 6))) throw expired();

    const user = await this.repo.findUserById(ticket.userId);
    if (!user) throw expired();
    this.login.assertAccountActive(user);

    let verifiedProof = false;
    if (input.password && this.passwords) {
      const cred = await this.repo.getPassword(user.id);
      const ok = cred
        ? await this.passwords.verify(input.password, cred.passwordHash)
        : await this.passwords.verifyDummy(input.password);
      if (!ok) {
        await this.limiter?.consume('google-link:fail', user.id, 8, 900);
        await this.events.record(user.id, SecurityEventType.LOGIN_FAILED, {
          ...meta,
          failed: true,
          metadata: { action: 'google_link' },
        });
        throw new BadRequestException({
          code: 'INVALID_CREDENTIALS',
          message: 'That password is incorrect.',
        });
      }
      verifiedProof = true;
    } else if (input.challengeId && input.otp && this.challenges) {
      await this.challenges.verify({
        challengeId: input.challengeId,
        otp: input.otp,
        purposes: [ChallengePurpose.STEP_UP],
        userId: user.id,
        meta,
      });
      verifiedProof = true;
    }

    if (!verifiedProof) {
      throw new BadRequestException({
        code: 'OWNERSHIP_PROOF_REQUIRED',
        message: 'Verify your existing password or one-time code before connecting Google.',
      });
    }

    if (this.mfa && (await this.mfa.isEnabled(user.id))) {
      const mfaOk = await this.mfa.verify(user.id, {
        code: input.mfaCode,
        recoveryCode: input.recoveryCode,
      });
      if (!mfaOk) {
        await this.limiter?.consume('google-link:fail', user.id, 8, 900);
        await this.events.record(user.id, SecurityEventType.MFA_FAILED, { ...meta, failed: true });
        throw new BadRequestException({
          code: 'MFA_CODE_INVALID',
          message: 'Enter your authenticator or recovery code to link this Google account.',
        });
      }
    }

    if (!(await this.repo.consumeTicket(ticket.id))) throw expired();
    await this.limiter?.reset('google-link:fail', user.id);

    const payload = JSON.parse(ticket.payload || '{}') as {
      providerAccountId: string;
      email: string;
      displayName?: string | null;
      avatarUrl?: string | null;
      redirect?: string | null;
    };
    await this.link(
      user.id,
      {
        iss: 'https://accounts.google.com',
        aud: '',
        sub: payload.providerAccountId,
        exp: 0,
        iat: 0,
        email: payload.email,
        email_verified: true,
        name: payload.displayName || undefined,
        picture: payload.avatarUrl || undefined,
      },
      meta,
    );

    const result = await this.login.complete(user, LoginMethod.GOOGLE, meta, {
      rememberMe: input.rememberMe,
      clientPlatform: input.clientPlatform,
      deviceId: input.deviceId,
    });
    return { result, redirect: payload.redirect || null };
  }

  private async link(userId: string, claims: GoogleClaims, meta: RequestMeta): Promise<void> {
    const owner = await this.repo.findOAuth(GOOGLE, claims.sub);
    if (owner && owner.userId !== userId) {
      throw new ConflictException({
        code: 'GOOGLE_ALREADY_LINKED',
        message: 'This Google account is connected to a different account.',
      });
    }
    if (!owner) {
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
        displayName: claims.name || null,
        avatarUrl: claims.picture || null,
      });
      await this.repo.upsertAuthMethod(userId, LoginMethod.GOOGLE, { enabled: true });
      await this.events.record(userId, SecurityEventType.GOOGLE_CONNECTED, meta);
    }
    const existingUser = await this.repo.findUserById(userId);
    if (existingUser && ((!existingUser.avatarUrl && claims.picture) || (!existingUser.displayName && claims.name))) {
      await this.repo
        .updateUser(userId, {
          ...(!existingUser.avatarUrl && claims.picture ? { avatarUrl: claims.picture } : {}),
          ...(!existingUser.displayName && claims.name ? { displayName: claims.name } : {}),
        })
        .catch(() => null);
    }
  }

  private async exchange(code: string, verifier: string): Promise<string> {
    const { clientId, clientSecret, redirectUri } = await this.resolveCfg();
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
    const c = await this.resolveCfg();
    const validAudiences = [c.clientId, c.androidClientId, c.iosClientId].filter(Boolean);
    if (!validAudiences.includes(claims.aud)) throw fail('audience');
    if (!(claims.exp > now - 60) || claims.iat > now + 300) throw fail('expired');
    if (!nonce || claims.nonce !== nonce) throw fail('nonce');
    if (!claims.sub) throw fail('subject');
    return claims;
  }
}
