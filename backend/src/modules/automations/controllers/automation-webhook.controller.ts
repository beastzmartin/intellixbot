import { Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AutomationWebhooksService } from '../services/automation-webhooks.service';

/**
 * Public receiver for incoming automation webhooks. No user session: the caller proves itself with the HMAC
 * signature over the exact bytes (the `/webhooks/` path keeps the raw body), a fresh timestamp and the per-rule
 * secret. Throttled per address on top of the per-rule limit.
 */
@ApiTags('Automation Studio')
@Controller('webhooks/automations')
export class AutomationWebhookController {
  constructor(private readonly webhooks: AutomationWebhooksService) {}

  @Post(':hookId')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ApiOperation({ summary: 'Signed call that starts an automation rule' })
  receive(@Param('hookId', ParseUUIDPipe) id: string, @Req() req: Request & { rawBody?: Buffer }) {
    return this.webhooks.receive(
      id,
      req.rawBody,
      req.headers as Record<string, string | string[] | undefined>,
    );
  }
}
