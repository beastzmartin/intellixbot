import { Body, Logger, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { WhatsAppInboundService } from './whatsapp-inbound.service';

/**
 * Platform WhatsApp webhook: /api/v1/integrations/webhooks/whatsapp. No session; every request proves itself
 * with the verify token (GET) or the HMAC signature over the raw body (POST). Workspace-owned numbers keep
 * using /integrations/webhooks/whatsapp/:id.
 */
@ApiTags('Integrations Hub')
@Controller('integrations/webhooks/whatsapp')
export class WhatsAppInboundController {
  private readonly logger = new Logger(WhatsAppInboundController.name);

  constructor(private readonly inbound: WhatsAppInboundService) {}

  @Get()
  @ApiExcludeEndpoint()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Query('echo') echo: string,
    @Query('challange') intellixChallenge: string,
    @Res() res: Response,
  ) {
    // IntellixAPI's "create webhook" check: GET ?echo=true&challange=<code> (their spelling) must echo the code
    const echoed = this.inbound.echoChallenge(echo, intellixChallenge);
    res.status(200).type('text/plain').send(echoed ?? this.inbound.verify(mode, token, challenge));
  }

  /** The same receiver for a provider that cannot sign requests: the last path segment is the shared secret. */
  @Get('platform/:key')
  @ApiExcludeEndpoint()
  verifyKeyed(@Param('key') key: string, @Query('echo') echo: string, @Query('challange') intellixChallenge: string, @Res() res: Response) {
    this.inbound.assertUrlKey(key);
    res.status(200).type('text/plain').send(this.inbound.echoChallenge(echo, intellixChallenge) ?? 'ok');
  }

  @SkipThrottle()
  @Post('platform/:key')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receiveKeyed(@Param('key') key: string, @Req() req: any, @Body() body: unknown) {
    await this.inbound.receive(req.rawBody, undefined, body, key);
    return { received: true };
  }

  @SkipThrottle()
  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receive(@Req() req: any, @Headers('x-hub-signature-256') signature: string, @Body() body: unknown) {
    try {
      await this.inbound.receive(req.rawBody, signature, body);
    } catch (e) {
      // Diagnostics for provider onboarding: header names and body keys only, never values
      this.logger.warn(
        `Webhook refused. headers=[${Object.keys(req.headers || {}).join(',')}] bodyKeys=[${Object.keys(body && typeof body === 'object' ? (body as object) : {}).join(',')}] rawBody=${req.rawBody ? 'yes' : 'no'}`,
      );
      throw e;
    }
    return { received: true };
  }
}
