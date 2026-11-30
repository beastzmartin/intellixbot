import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Session, User } from '@prisma/client';
import { Request } from 'express';
import { requestMeta } from '../auth-cookies';
import { LOGIN_METHODS, LoginMethod } from '../auth.constants';
import { CurrentSession } from '../decorators/current-session.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import {
  ChallengeProofDto,
  MfaProofDto,
  ReauthenticateDto,
  ResolveIdentifierDto,
  SetMethodDto,
  SetPasswordDto,
  StartIdentifierChangeDto,
  StepUpOtpDto,
  TotpCodeDto,
} from '../dto/multi-login.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RequireRecentAuth } from '../guards/recent-auth.guard';
import { AccountSecurityService } from '../services/account-security.service';
import { SecurityEventService } from '../services/security-event.service';

function identifierType(raw: string): 'EMAIL' | 'PHONE' {
  const t = raw.toUpperCase();
  if (t !== 'EMAIL' && t !== 'PHONE') throw new BadRequestException('Unknown identifier type.');
  return t;
}

@ApiTags('Account Security')
@Controller('account')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class AccountSecurityController {
  constructor(
    private readonly account: AccountSecurityService,
    private readonly events: SecurityEventService,
  ) {}

  @Get('security')
  @ApiOperation({ summary: 'Login Methods, Verification, Password, MFA & Google Status' })
  overview(@CurrentUser() user: User, @CurrentSession() session: Session) {
    return this.account.overview(user, session);
  }

  @Get('security-events')
  @ApiOperation({ summary: 'Own Security Activity' })
  securityEvents(
    @CurrentUser('id') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.events.list(
      userId,
      Math.max(1, Number(page) || 1),
      Math.min(50, Math.max(1, Number(limit) || 20)),
    );
  }

  @Post('reauthenticate/otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send Step-Up Code' })
  stepUpOtp(@CurrentUser() user: User, @Body() dto: StepUpOtpDto, @Req() req: Request) {
    return this.account.sendStepUpOtp(user, dto.channel, requestMeta(req));
  }

  @Post('reauthenticate')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @ApiOperation({ summary: 'Confirm Identity For Sensitive Actions' })
  reauthenticate(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Body() dto: ReauthenticateDto,
    @Req() req: Request,
  ) {
    return this.account.reauthenticate(user, session, dto, requestMeta(req));
  }

  @Post('identifiers')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Add or Change Email / Mobile (sends verification code)' })
  startIdentifier(
    @CurrentUser() user: User,
    @Body() dto: StartIdentifierChangeDto,
    @Req() req: Request,
  ) {
    return this.account.startIdentifierChange(user, dto, requestMeta(req));
  }

  @Post('identifiers/verify')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Verify Added / Changed Identifier' })
  verifyIdentifier(@CurrentUser() user: User, @Body() dto: ChallengeProofDto, @Req() req: Request) {
    return this.account.verifyIdentifierChange(user, dto, requestMeta(req));
  }

  @Post('identifiers/resolve')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Resolve Duplicate Account (move a proven identifier)' })
  resolveIdentifier(
    @CurrentUser() user: User,
    @Body() dto: ResolveIdentifierDto,
    @Req() req: Request,
  ) {
    return this.account.resolveIdentifierConflict(user, dto, requestMeta(req));
  }

  @Delete('identifiers/:type')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Remove Email or Mobile Number' })
  removeIdentifier(@CurrentUser() user: User, @Param('type') type: string, @Req() req: Request) {
    return this.account.removeIdentifier(user, identifierType(type), requestMeta(req));
  }

  @Patch('login-methods/:method')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Enable or Disable a Login Method' })
  setMethod(
    @CurrentUser() user: User,
    @Param('method') method: string,
    @Body() dto: SetMethodDto,
    @Req() req: Request,
  ) {
    if (!LOGIN_METHODS.includes(method as LoginMethod)) {
      throw new BadRequestException('Unknown login method.');
    }
    return this.account.setMethodEnabled(
      user,
      method as LoginMethod,
      dto.enabled,
      requestMeta(req),
    );
  }

  @Put('password')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Create or Change Password' })
  setPassword(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Body() dto: SetPasswordDto,
    @Req() req: Request,
  ) {
    return this.account.setPassword(user, session, dto, requestMeta(req));
  }

  @Delete('password')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Remove Password' })
  removePassword(@CurrentUser() user: User, @Req() req: Request) {
    return this.account.removePassword(user, requestMeta(req));
  }

  @Delete('google')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Disconnect Google' })
  disconnectGoogle(@CurrentUser() user: User, @Req() req: Request) {
    return this.account.disconnectGoogle(user, requestMeta(req));
  }

  @Post('mfa/totp')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Begin Authenticator App Setup' })
  beginMfa(@CurrentUser() user: User) {
    return this.account.beginMfa(user);
  }

  @Post('mfa/totp/confirm')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Confirm Authenticator App & Receive Recovery Codes' })
  confirmMfa(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Body() dto: TotpCodeDto,
    @Req() req: Request,
  ) {
    return this.account.confirmMfa(user, session, dto.code, requestMeta(req));
  }

  @Post('mfa/totp/disable')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Turn Off Two-Factor Authentication' })
  disableMfa(@CurrentUser() user: User, @Body() dto: MfaProofDto, @Req() req: Request) {
    return this.account.disableMfa(user, dto, requestMeta(req));
  }

  @Post('mfa/recovery-codes')
  @HttpCode(HttpStatus.OK)
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Regenerate Recovery Codes' })
  recoveryCodes(@CurrentUser() user: User, @Req() req: Request) {
    return this.account.regenerateRecoveryCodes(user, requestMeta(req));
  }
}
