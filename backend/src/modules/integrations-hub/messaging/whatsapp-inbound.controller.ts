import { Body, Controller, Get, Headers, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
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
  constructor(private readonly inbound: WhatsAppInboundService) {}

  @Get()
  @ApiExcludeEndpoint()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    res.status(200).type('text/plain').send(this.inbound.verify(mode, token, challenge));
  }

  @SkipThrottle()
  @Post()
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async receive(@Req() req: any, @Headers('x-hub-signature-256') signature: string, @Body() body: unknown) {
    await this.inbound.receive(req.rawBody, signature, body);
    return { received: true };
  }
}
