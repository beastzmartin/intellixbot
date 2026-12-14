import { isLocalRuntime } from '../../../config/runtime-mode';
import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, Length } from 'class-validator';
import type { CookieOptions, Request, Response } from 'express';
import { requestMeta, setAuthCookies } from '../../auth/auth-cookies';
import { CurrentSession } from '../../auth/decorators/current-session.decorator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ImpersonationService } from './impersonation.service';

/** Same scope as the refresh cookie, so the admin's parked refresh token is only ever sent here and to refresh. */
const REFRESH_PATH = '/api/v1/auth/refresh';
const ADMIN_PARK_COOKIE = 'admin_refresh_token';
const cookieBase = (): CookieOptions => ({
  httpOnly: true,
  secure: !isLocalRuntime(),
  sameSite: 'lax',
  path: REFRESH_PATH,
});

class RedeemImpersonationDto {
  @IsString() @Length(20, 200) code!: string;
}

/**
 * Browser half of "log in as". Lives under /auth/refresh/ on purpose: browsers send the HttpOnly refresh
 * cookie only to that path, which lets the server park the administrator's own refresh token while they act
 * as the user and hand it back on exit, without any script ever seeing either token.
 */
@ApiTags('Authentication')
@Controller('auth')
export class ImpersonationSessionController {
  constructor(private readonly impersonation: ImpersonationService) {}

  @Post('refresh/impersonation/start')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Redeem a "log in as" code from the admin console and switch this browser to the user' })
  async start(
    @Body() dto: RedeemImpersonationDto,
    @CurrentUser('id') adminUserId: string,
    @CurrentSession() current: { impersonationId?: string | null },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (current?.impersonationId) {
      throw new ForbiddenException({ code: 'ALREADY_IMPERSONATING', message: 'Exit the current "log in as" first.' });
    }
    const meta = requestMeta(req);
    const out = await this.impersonation.redeem(dto.code, adminUserId, meta);
    const adminRefresh = req.cookies?.refresh_token as string | undefined;
    if (adminRefresh) {
      res.cookie(ADMIN_PARK_COOKIE, adminRefresh, { ...cookieBase(), maxAge: 24 * 3600 * 1000 });
    }
    setAuthCookies(res, out.tokens, false);
    return { impersonationId: out.impersonationId, expiresAt: out.expiresAt, targetUserId: out.targetUserId, adminSessionParked: Boolean(adminRefresh) };
  }

  /** Works even after the user session expired: it is identified by the refresh cookie, not the access token. */
  @Post('refresh/impersonation/exit')
  @HttpCode(200)
  @ApiOperation({ summary: 'End "log in as" and give this browser back to the administrator' })
  async exit(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const meta = requestMeta(req);
    const current = req.cookies?.refresh_token as string | undefined;
    const sessionId = current?.split('.')[0];
    const ended = sessionId ? await this.impersonation.endBySession(sessionId, 'ADMIN_EXIT', meta).catch(() => null) : null;
    const parked = req.cookies?.[ADMIN_PARK_COOKIE] as string | undefined;
    if (!ended) return { ended: false, adminRestored: false };
    res.clearCookie('access_token', { httpOnly: true, secure: cookieBase().secure, sameSite: 'lax' });
    res.clearCookie(ADMIN_PARK_COOKIE, cookieBase());
    if (parked) {
      // The browser calls /auth/refresh next and is signed in as the administrator again.
      res.cookie('refresh_token', parked, { ...cookieBase(), maxAge: 30 * 24 * 3600 * 1000 });
      return { ended: true, adminRestored: true };
    }
    res.clearCookie('refresh_token', cookieBase());
    return { ended: true, adminRestored: false };
  }

  @Get('impersonation/status')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Whether this browser is signed in as another user by an administrator' })
  async status(@CurrentSession() session: { impersonationId?: string | null; expiresAt: Date }) {
    const info = await this.impersonation.describeSession(session);
    return info ? { active: true, ...info } : { active: false };
  }
}
