import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { Session, User } from '@prisma/client';
import {
  clearAuthCookies,
  ensureDeviceCookie,
  publicTokens,
  requestMeta,
  setAuthCookies,
} from '../auth-cookies';
import { SecurityEventType } from '../auth.constants';
import { CurrentSession } from '../decorators/current-session.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  ChallengeProofDto,
  CompleteRegistrationDto,
  EmailRegisterStartDto,
  ForgotPasswordDto,
  MfaLoginDto,
  PasswordLoginDto,
  PhoneGateSendDto,
  PhoneGateVerifyDto,
  RegisterDto,
  RegistrationPhoneSendDto,
  RegistrationPhoneVerifyDto,
  ResetPasswordDto,
  SendEmailOtpDto,
  VerifyRegistrationDto,
} from '../dto/multi-login.dto';
import { RefreshTokenDto } from '../dto/refresh-token.dto';
import { ResendOtpDto } from '../dto/resend-otp.dto';
import { SendOtpDto } from '../dto/send-otp.dto';
import { VerifyOtpDto } from '../dto/verify-otp.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { AccountSecurityService } from '../services/account-security.service';
import { AuthService, RegistrationRequired } from '../services/auth.service';
import { ChallengeService } from '../services/challenge.service';
import { LoginResult, LoginService, presentUser } from '../services/login.service';
import { RecoveryService } from '../services/recovery.service';
import { SecurityEventService } from '../services/security-event.service';
import { SessionService } from '../services/session.service';

const SENSITIVE = { default: { limit: 20, ttl: 60_000 } };

@ApiTags('Authentication & Sessions')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly sessionService: SessionService,
    private readonly loginService: LoginService,
    private readonly recovery: RecoveryService,
    private readonly challenges: ChallengeService,
    private readonly account: AccountSecurityService,
    private readonly events: SecurityEventService,
  ) {}

  /** Turns a completed login into cookies (web) or body tokens (native clients). */
  private respond(
    res: Response,
    result: LoginResult | RegistrationRequired,
    opts: { clientPlatform?: string; rememberMe?: boolean },
  ) {
    if (!('tokens' in result)) return result;
    setAuthCookies(res, result.tokens, opts.rememberMe !== false);
    return { ...result, tokens: publicTokens(result.tokens, opts.clientPlatform) };
  }

  @Get('providers')
  @ApiOperation({
    summary: 'Available Sign-In Methods',
    description: 'Methods this server can currently perform. Clients must hide everything else.',
  })
  providers() {
    return this.account.providers();
  }

  @Post(['send-otp', 'otp/send'])
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({
    summary: 'Request Login / Registration WhatsApp OTP',
    description:
      'Validates mobile number, enforces rate limits, and dispatches WhatsApp OTP via IntellixAPI.',
  })
  @ApiResponse({ status: 200, description: 'OTP challenge initiated successfully.' })
  @ApiResponse({ status: 429, description: 'Abuse rate limit or cooldown violated.' })
  @ApiResponse({ status: 503, description: 'WhatsApp delivery is not configured or failed.' })
  async sendOtp(@Body() dto: SendOtpDto, @Req() req: Request) {
    const meta = requestMeta(req);
    return this.authService.sendOtp(dto, meta.ipAddress, meta.userAgent, meta.requestId);
  }

  @Post('email-otp/send')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Request Email One-Time Code' })
  @ApiResponse({ status: 503, description: 'Email delivery is not configured or failed.' })
  async sendEmailOtp(@Body() dto: SendEmailOtpDto, @Req() req: Request) {
    return this.authService.sendEmailOtp(dto.email, requestMeta(req));
  }

  @Post(['verify-otp', 'otp/verify'])
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({
    summary: 'Verify WhatsApp or Email OTP & Authenticate',
    description:
      'Verifies a login code and issues a session, an MFA challenge, or (unknown email) a registration token.',
  })
  @ApiResponse({ status: 200, description: 'Successfully authenticated. Session created.' })
  @ApiResponse({ status: 400, description: 'Invalid, expired, or consumed OTP code.' })
  async verifyOtp(
    @Body() dto: VerifyOtpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = requestMeta(req);
    const result = await this.authService.verifyOtp(
      dto,
      meta.ipAddress,
      meta.userAgent,
      ensureDeviceCookie(req, res),
    );
    return this.respond(res, result, dto);
  }

  @Post(['resend-otp', 'otp/resend'])
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({
    summary: 'Resend One-Time Code',
    description: 'Enforces the cooldown, invalidates the old code, and sends a replacement.',
  })
  @ApiResponse({ status: 200, description: 'Replacement OTP challenge issued.' })
  @ApiResponse({ status: 429, description: 'Resend cooldown still active.' })
  async resendOtp(@Body() dto: ResendOtpDto, @Req() req: Request) {
    const meta = requestMeta(req);
    return this.authService.resendOtp(dto, meta.ipAddress, meta.userAgent, meta.requestId);
  }

  @Get('challenges/:challengeId')
  @ApiOperation({ summary: 'One-Time Code Delivery Status' })
  async challengeStatus(@Param('challengeId') challengeId: string) {
    return this.challenges.status(challengeId);
  }

  @Post('login/password')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Sign In With Email or Verified Mobile Number and Password' })
  @ApiResponse({
    status: 400,
    description: 'INVALID_CREDENTIALS (identical for unknown accounts).',
  })
  async loginWithPassword(
    @Body() dto: PasswordLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    return this.respond(res, await this.authService.loginWithPassword(dto, meta), dto);
  }

  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Complete Sign-In With Authenticator or Recovery Code' })
  async verifyMfa(
    @Body() dto: MfaLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    const result = await this.loginService.completeMfa(dto.mfaToken, dto, meta);
    if (!('session' in result)) {
      return result;
    }
    const session = await this.sessionService.findSession(result.session.id);
    return this.respond(res, result, {
      clientPlatform: session?.clientPlatform,
      rememberMe: session?.rememberMe,
    });
  }

  @Post('register')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({
    summary: 'Start Registration',
    description: 'Sends a verification code. No account exists until the code is verified.',
  })
  async register(@Body() dto: RegisterDto, @Req() req: Request) {
    return this.authService.startRegistration(dto, requestMeta(req));
  }

  @Post('register/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Verify Registration Code & Create Account' })
  async verifyRegistration(
    @Body() dto: VerifyRegistrationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    return this.respond(res, await this.authService.verifyRegistration(dto, meta), dto);
  }

  @Post('register/complete')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Finish Registration For a Verified Email (Email OTP or Google)' })
  async completeRegistration(
    @Body() dto: CompleteRegistrationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    return this.respond(res, await this.authService.completeRegistration(dto, meta), dto);
  }

  @Post('register/email-start')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Start Email+Password Registration (sends email OTP, reserves mobile check)' })
  async startEmailRegistration(@Body() dto: EmailRegisterStartDto, @Req() req: Request) {
    return this.authService.startEmailRegistration(dto, requestMeta(req));
  }

  @Post('register/email-verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Verify Registration Email OTP & Dispatch Mandatory WhatsApp OTP' })
  async verifyEmailRegistration(@Body() dto: VerifyRegistrationDto, @Req() req: Request) {
    return this.authService.verifyEmailRegistration(dto, requestMeta(req));
  }

  @Post('register/phone-send')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Send or Resend Mandatory WhatsApp OTP During Registration' })
  async sendRegistrationPhoneOtp(@Body() dto: RegistrationPhoneSendDto, @Req() req: Request) {
    return this.authService.sendRegistrationPhoneOtp(dto, requestMeta(req));
  }

  @Post('register/phone-verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Verify Mandatory Mobile WhatsApp OTP & Complete Registration' })
  async verifyRegistrationPhoneOtp(
    @Body() dto: RegistrationPhoneVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    return this.respond(res, await this.authService.verifyRegistrationPhoneOtp(dto, meta), dto);
  }

  @Post('phone-gate/send')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Send WhatsApp OTP for Returning Unverified-Phone Gate' })
  async sendPhoneGateOtp(@Body() dto: PhoneGateSendDto, @Req() req: Request) {
    return this.authService.sendPhoneGateOtp(dto, requestMeta(req));
  }

  @Post('phone-gate/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Verify Mobile WhatsApp OTP & Unlock Workspace Session' })
  async verifyPhoneGateOtp(
    @Body() dto: PhoneGateVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    return this.respond(res, await this.authService.verifyPhoneGateOtp(dto, meta), dto);
  }

  @Post('password/forgot')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Request Password Reset Code (Account-Enumeration Safe)' })
  async forgotPassword(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.recovery.start(dto, requestMeta(req));
  }

  @Post('password/forgot/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Verify Password Reset Code' })
  async verifyForgotPassword(@Body() dto: ChallengeProofDto, @Req() req: Request) {
    return this.recovery.verify(dto, requestMeta(req));
  }

  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @Throttle(SENSITIVE)
  @ApiOperation({ summary: 'Set a New Password & Sign Out Every Device' })
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.recovery.reset(dto, requestMeta(req));
    clearAuthCookies(res);
    return result;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh Access Token',
    description: 'Rotates refresh token and issues new access token pair with reuse detection.',
  })
  @ApiResponse({ status: 200, description: 'Session refreshed.' })
  @ApiResponse({ status: 401, description: 'Invalid, expired, or reused refresh token.' })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const compositeToken = dto.refreshToken || req.cookies?.['refresh_token'];
    if (!compositeToken) {
      throw new UnauthorizedException('Missing refresh token in request body or cookie.');
    }
    const meta = requestMeta(req);
    const result = await this.sessionService
      .rotateSession(compositeToken, meta.ipAddress, meta.userAgent)
      .catch((err) => {
        if (err instanceof UnauthorizedException) clearAuthCookies(res);
        throw err;
      });
    setAuthCookies(res, result.tokens, result.session.rememberMe !== false);
    return {
      session: { id: result.session.id },
      user: presentUser(result.user),
      tokens: publicTokens(result.tokens, result.session.clientPlatform),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({
    summary: 'Revoke Current Session (Logout)',
    description: 'Revokes the active session and clears authentication cookies.',
  })
  @ApiResponse({ status: 200, description: 'Session revoked successfully.' })
  async logout(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessionService.revokeSession(session.id, user.id, 'USER_LOGOUT');
    await this.events.record(user.id, SecurityEventType.LOGOUT, {
      ...requestMeta(req),
      sessionId: session.id,
    });
    clearAuthCookies(res);
    return { message: 'Successfully logged out.' };
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({
    summary: 'Revoke All User Sessions',
    description: 'Revokes all active sessions across all devices for the current user.',
  })
  @ApiResponse({ status: 200, description: 'All active sessions revoked.' })
  async logoutAll(
    @CurrentUser() user: User,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.sessionService.revokeAllUserSessions(user.id, 'LOGOUT_ALL_DEVICES');
    await this.events.record(user.id, SecurityEventType.ALL_SESSIONS_REVOKED, requestMeta(req));
    clearAuthCookies(res);
    return { message: 'Successfully logged out from all devices.' };
  }

  @Post('sessions/revoke-others')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Sign Out From All Other Devices' })
  async revokeOthers(
    @CurrentUser('id') userId: string,
    @CurrentSession('id') sessionId: string,
    @Req() req: Request,
  ) {
    await this.sessionService.revokeAllUserSessions(userId, 'LOGOUT_OTHER_DEVICES', sessionId);
    await this.events.record(userId, SecurityEventType.ALL_SESSIONS_REVOKED, requestMeta(req));
    return { message: 'All other devices were signed out.' };
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({
    summary: 'Get Current Authenticated User',
    description: 'Retrieves current user identity, verification status, and profile information.',
  })
  @ApiResponse({ status: 200, description: 'Authenticated user profile returned.' })
  async getMe(@CurrentUser() user: User) {
    return { ...presentUser(user), createdAt: user.createdAt };
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({
    summary: 'List User Active Sessions',
    description: 'Lists all authorized active multi-device sessions for current user.',
  })
  @ApiResponse({ status: 200, description: 'List of active sessions.' })
  async listSessions(
    @CurrentUser('id') userId: string,
    @CurrentSession('id') currentSessionId: string,
  ) {
    return this.sessionService.listUserSessions(userId, currentSessionId);
  }

  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({
    summary: 'Revoke Specific Session',
    description: 'Terminates a specific active session belonging to current user.',
  })
  @ApiResponse({ status: 200, description: 'Session revoked.' })
  async revokeSession(
    @Param('id') targetSessionId: string,
    @CurrentUser('id') userId: string,
    @Req() req: Request,
  ) {
    await this.sessionService.revokeSession(targetSessionId, userId, 'REMOTE_REVOCATION');
    await this.events.record(userId, SecurityEventType.SESSION_REVOKED, {
      ...requestMeta(req),
      sessionId: targetSessionId,
    });
    return { message: 'Session revoked.' };
  }
}
