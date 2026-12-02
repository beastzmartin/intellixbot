import { Body, Controller, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength } from 'class-validator';
import { Request, Response } from 'express';
import {
  ensureDeviceCookie,
  publicTokens,
  requestMeta,
  setAuthCookies,
} from '../../auth/auth-cookies';
import { StartActivationDto, VerifyActivationDto } from '../dto/people.dto';
import { AccountActivationService } from '../services/account-activation.service';

class ActivationTokenDto {
  @IsString()
  @MaxLength(200)
  token!: string;
}

/** Public by design: the recipient has no session yet. Tokens travel in bodies, never in URLs. */
@ApiTags('People & Accounts')
@Controller('account-activation')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class ActivationController {
  constructor(private readonly activation: AccountActivationService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview An Owner-Created Account' })
  preview(@Body() dto: ActivationTokenDto) {
    return this.activation.preview(dto.token);
  }

  @Post('start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send A Verification Code To The Invited Contact' })
  start(@Body() dto: StartActivationDto, @Req() req: Request) {
    return this.activation.start(dto, requestMeta(req));
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify The Contact And Sign In' })
  async verify(
    @Body() dto: VerifyActivationDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = { ...requestMeta(req), deviceToken: ensureDeviceCookie(req, res) };
    const { result, invitationId } = await this.activation.verify(dto, meta);
    if (!('tokens' in result)) return { ...result, invitationId };
    setAuthCookies(res, result.tokens, dto.rememberMe !== false);
    return { ...result, tokens: publicTokens(result.tokens), invitationId };
  }
}
