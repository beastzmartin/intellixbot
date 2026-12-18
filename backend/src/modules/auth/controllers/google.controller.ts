import { isLocalRuntime } from '../../../config/runtime-mode';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Session, User } from '@prisma/client';
import { Request, Response } from 'express';
import { ensureDeviceCookie, publicTokens, requestMeta, setAuthCookies } from '../auth-cookies';
import { CurrentSession } from '../decorators/current-session.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  GoogleExchangeDto,
  GoogleLinkChallengeDto,
  GoogleLinkConfirmDto,
  GoogleNativeDto,
  GoogleStartDto,
} from '../dto/multi-login.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RequireRecentAuth } from '../guards/recent-auth.guard';
import { GoogleOAuthService } from '../services/google-oauth.service';
import { LoginResult } from '../services/login.service';

const STATE_COOKIE = 'oauth_state';

/** Only same-application paths may be used as post-login destinations. */
export function safeInternalPath(path?: string | null): string | null {
  return path && /^\/(?![/\\])[^\s\\]*$/.test(path) ? path : null;
}

@ApiTags('Authentication & Sessions')
@Controller('auth/google')
export class GoogleController {
  private readonly logger = new Logger(GoogleController.name);
  private readonly webUrl: string;
  private readonly allowedWebOrigins: Set<string>;

  constructor(
    private readonly google: GoogleOAuthService,
    private readonly config: ConfigService,
  ) {
    this.webUrl = config
      .get<string>('intellix.appWebUrl', 'http://localhost:3000')
      .replace(/\/$/, '');
    const corsOrigins = config.get<string[]>('app.cors.allowedOrigins', []);
    this.allowedWebOrigins = new Set(
      [this.webUrl, ...corsOrigins]
        .map((o) => {
          try {
            return new URL(o).origin;
          } catch {
            return '';
          }
        })
        .filter(Boolean),
    );
  }

  private resolveAllowedWebUrl(req: Request): string | undefined {
    const raw =
      (typeof req.headers.origin === 'string' && req.headers.origin) ||
      (typeof req.headers.referer === 'string' && req.headers.referer) ||
      '';
    if (!raw) return undefined;
    try {
      const origin = new URL(raw).origin;
      if (this.allowedWebOrigins.has(origin)) return origin;
      if (isLocalRuntime() && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
        return origin;
      }
    } catch {
      // ignore invalid origin/referer
    }
    return undefined;
  }

  private stateCookie(res: Response, state: string): void {
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      secure: !isLocalRuntime(),
      sameSite: 'lax',
      path: '/api/v1/auth/google',
      maxAge: 600_000,
    });
  }

  @Post('start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Begin Google Sign-In' })
  async start(
    @Body() dto: GoogleStartDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { authorizationUrl, state } = await this.google.start({
      mode: 'LOGIN',
      redirect: safeInternalPath(dto.redirect) || undefined,
      webUrl: this.resolveAllowedWebUrl(req),
    });
    this.stateCookie(res, state);
    return { authorizationUrl };
  }

  @Post('exchange')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange single-use Google callback code for session cookies and access token' })
  async exchange(@Body() dto: GoogleExchangeDto, @Res({ passthrough: true }) res: Response) {
    const tokens = await this.google.redeemExchangeCode(dto.code);
    setAuthCookies(res, tokens, true);
    return { tokens: publicTokens(tokens, 'WEB') };
  }

  @Post('link/start')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @RequireRecentAuth()
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Connect Google To The Current Account' })
  async linkStart(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { authorizationUrl, state } = await this.google.start({
      mode: 'LINK',
      userId: user.id,
      sessionId: session.id,
      webUrl: this.resolveAllowedWebUrl(req),
    });
    this.stateCookie(res, state);
    return { authorizationUrl };
  }

  private formatLoginResult(
    res: Response,
    result: LoginResult,
    opts: { clientPlatform?: string; rememberMe?: boolean },
  ) {
    if ('tokens' in result) {
      setAuthCookies(res, result.tokens, opts.rememberMe !== false);
      return { ...result, tokens: publicTokens(result.tokens, opts.clientPlatform) };
    }
    return result;
  }

  @Post('native/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Begin Native Google Sign-In',
    description:
      'Returns a nonce for the Google SDK and a challenge token the app keeps and sends with the ID token. Single use, valid for 10 minutes.',
  })
  startNative() {
    return this.google.startNative();
  }

  @Post('native')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mobile Native / One-Tap Google Sign-In (ID token verification)' })
  async nativeLogin(
    @Body() dto: GoogleNativeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    const out = await this.google.nativeLogin(dto, meta);
    if (out.kind === 'LOGIN') {
      return this.formatLoginResult(res, out.result, dto);
    }
    return out;
  }

  @Post('link/challenge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send Verification OTP to Confirm Guided Google Account Linking' })
  async sendLinkChallenge(@Body() dto: GoogleLinkChallengeDto, @Req() req: Request) {
    return this.google.sendLinkChallenge(dto, requestMeta(req));
  }

  @Post('link/confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify Ownership and Connect Google Account to Existing Account' })
  async confirmLink(
    @Body() dto: GoogleLinkConfirmDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    const { result, redirect } = await this.google.confirmLink(dto, meta);
    const body = this.formatLoginResult(res, result, dto);
    return { ...body, redirect };
  }

  @Get('callback')
  @ApiOperation({ summary: 'Google OAuth Callback (browser redirect)' })
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') providerError: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const cookieState = req.cookies?.[STATE_COOKIE] as string | undefined;
    res.clearCookie(STATE_COOKIE, { path: '/api/v1/auth/google' });
    let targetWebUrl = this.webUrl;
    // Tokens travel in the URL fragment, which browsers never send to servers or in Referer.
    const go = (path: string, fragment: Record<string, string> = {}) =>
      res.redirect(`${targetWebUrl}${path}#${new URLSearchParams(fragment)}`);
    if (providerError) return go('/login', { error: 'GOOGLE_CANCELLED' });
    try {
      const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
      const out = await this.google.callback({ code, state, cookieState }, meta);
      if (out.webUrl) targetWebUrl = out.webUrl;
      if (out.kind === 'LINKED') return go('/account', { tab: 'connected', connected: 'google' });
      const redirect: Record<string, string> = out.redirect ? { redirect: out.redirect } : {};
      if (out.kind === 'LINK_REQUIRED') {
        return go('/login', {
          error: out.errorCode,
          linkToken: out.linkToken,
          email: out.maskedEmail,
          ...(out.maskedPhoneNumber ? { phone: out.maskedPhoneNumber } : {}),
          ...(out.displayName ? { displayName: out.displayName } : {}),
          methods: out.availableMethods.join(','),
          hasMfa: String(out.hasMfa),
          ...redirect,
        });
      }
      if (out.kind === 'REGISTER') {
        return go('/register', {
          registrationToken: out.result.registrationToken,
          displayName: out.displayName,
          email: out.email,
          ...(out.avatarUrl ? { avatarUrl: out.avatarUrl } : {}),
          provider: 'GOOGLE',
          ...redirect,
        });
      }
      if ('mfaRequired' in out.result && out.result.mfaRequired) {
        return go('/login', { mfaToken: out.result.mfaToken, ...redirect });
      }
      if ('phoneVerificationRequired' in out.result && out.result.phoneVerificationRequired) {
        return go('/login', {
          phoneVerificationToken: out.result.phoneVerificationToken,
          hasPhone: String(out.result.hasPhoneOnFile),
          ...(out.result.maskedPhoneNumber ? { phone: out.result.maskedPhoneNumber } : {}),
          ...(out.result.userPreview.email ? { email: out.result.userPreview.email } : {}),
          ...(out.result.userPreview.displayName
            ? { displayName: out.result.userPreview.displayName }
            : {}),
          ...redirect,
        });
      }
      if ('tokens' in out.result) {
        setAuthCookies(res, out.result.tokens, true);
        const exchangeCode = await this.google.createExchangeCode(out.result.user.id, out.result.tokens);
        return go('/auth/callback', { ...redirect, code: exchangeCode });
      }
      return go('/auth/callback', redirect);
    } catch (err) {
      const body = (err as { getResponse?: () => { code?: string } }).getResponse?.();
      this.logger.warn(`Google callback failed: ${(err as Error).message}`);
      return go('/login', { error: body?.code || 'GOOGLE_SIGN_IN_FAILED' });
    }
  }
}
