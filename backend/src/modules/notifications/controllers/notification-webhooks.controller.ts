import {
  Controller,
  Get,
  Post,
  Query,
  Body,
  Headers,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { NotificationWebhookService } from '../services/notification-webhook.service';

@ApiTags('Notification Webhooks')
@SkipThrottle()
@Controller('webhooks/notifications')
export class NotificationWebhooksController {
  constructor(private readonly webhooks: NotificationWebhookService) {}

  @Get('whatsapp')
  @ApiOperation({ summary: 'WhatsApp IntellixAPI / Meta webhook verification handshake' })
  async verifyWhatsApp(
    @Res() res: Response,
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ) {
    const out = await this.webhooks.verifyWhatsAppChallenge({ mode, token, challenge });
    return res.status(HttpStatus.OK).type('text/plain').send(String(out));
  }

  @Post('whatsapp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inbound WhatsApp delivery status and opt-out webhook callback' })
  async receiveWhatsAppWebhook(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-hub-signature-256') signatureHeader?: string,
  ) {
    return this.webhooks.handleWhatsAppWebhook({
      body,
      rawBody: req.rawBody,
      signatureHeader,
    });
  }

  @Post('email')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Inbound Email delivery/bounce webhook callback' })
  async receiveEmailWebhook(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-email-signature') signatureHeader?: string,
  ) {
    return this.webhooks.handleEmailWebhook({
      body,
      rawBody: req.rawBody,
      signatureHeader,
      headers: req.headers as Record<string, string | string[] | undefined>,
    });
  }
}
