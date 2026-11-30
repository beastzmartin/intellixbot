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
import { ensureDeviceCookie, requestMeta, setAuthCookies } from '../auth-cookies';
import { CurrentSession } from '../decorators/current-session.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import { GoogleStartDto } from '../dto/multi-login.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RequireRecentAuth } from '../guards/recent-auth.guard';
import { GoogleOAuthService } from '../services/google-oauth.service';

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

  constructor(
    private readonly google: GoogleOAuthService,
    config: ConfigService,
  ) {
    this.webUrl = config
      .get<string>('intellix.appWebUrl', 'http://localhost:3000')
      .replace(/\/$/, '');
  }

  private stateCookie(res: Response, state: string): void {
    res.cookie(STATE_COOKIE, state, {
      httpOnly: true,
      secure: !['development', 'test'].includes(process.env.NODE_ENV || 'development'),
      sameSite: 'lax',
      path: '/api/v1/auth/google',
      maxAge: 600_000,
    });
  }

  @Post('start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Begin Google Sign-In' })
  async start(@Body() dto: GoogleStartDto, @Res({ passthrough: true }) res: Response) {
    const { authorizationUrl, state } = await this.google.start({
      mode: 'LOGIN',
      redirect: safeInternalPath(dto.redirect) || undefined,
    });
    this.stateCookie(res, state);
    return { authorizationUrl };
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
    @Res({ passthrough: true }) res: Response,
  ) {
    const { authorizationUrl, state } = await this.google.start({
      mode: 'LINK',
      userId: user.id,
      sessionId: session.id,
    });
    this.stateCookie(res, state);
    return { authorizationUrl };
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
    // Tokens travel in the URL fragment, which browsers never send to servers or in Referer.
    const go = (path: string, fragment: Record<string, string> = {}) =>
      res.redirect(`${this.webUrl}${path}#${new URLSearchParams(fragment)}`);
    if (providerError) return go('/login', { error: 'GOOGLE_CANCELLED' });
    try {
      const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
      const out = await this.google.callback({ code, state, cookieState }, meta);
      if (out.kind === 'LINKED') return go('/account', { tab: 'connected', connected: 'google' });
      const redirect: Record<string, string> = out.redirect ? { redirect: out.redirect } : {};
      if (out.kind === 'REGISTER') {
        return go('/register', {
          registrationToken: out.result.registrationToken,
          displayName: out.displayName,
          ...redirect,
        });
      }
      if (out.result.mfaRequired)
        return go('/login', { mfaToken: out.result.mfaToken, ...redirect });
      setAuthCookies(res, out.result.tokens, true);
      return go('/auth/callback', redirect);
    } catch (err) {
      const body = (err as { getResponse?: () => { code?: string } }).getResponse?.();
      this.logger.warn(`Google callback failed: ${(err as Error).message}`);
      return go('/login', { error: body?.code || 'GOOGLE_SIGN_IN_FAILED' });
    }
  }
}
