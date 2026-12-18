import { All, Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { isOriginExplicitlyAllowed, parseCorsAllowedOrigins } from '../../../config/cors-policy.util';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ConnectionsService } from '../core/connections.service';
import { CalendarConnectDto, CalendarSettingsDto, SetEnabledDto } from '../dto/hub.dto';
import { GoogleCalendarService } from '../google/google-calendar.service';
import { McpConnectionsService } from '../mcp/mcp-connections.service';
import { McpServerService } from '../mcp/mcp-server.service';
import { WhatsAppCloudService } from '../messaging/whatsapp-cloud.service';
import { actorOf } from './workspace-integrations.controller';

/** A person's own integrations (Google Calendar), independent of any workspace. */
@ApiTags('Integrations Hub')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('me/integrations')
export class PersonalIntegrationsController {
  constructor(
    private readonly calendar: GoogleCalendarService,
    private readonly connections: ConnectionsService,
  ) {}

  @Get('google-calendar')
  async calendarStatus(@CurrentUser('id') userId: string) {
    return { connection: await this.calendar.myConnection(userId), setup: await this.calendar.setupStatus() };
  }

  @Post('google-calendar/connect')
  @ApiOperation({ summary: 'Starts Google consent; returns the URL to open' })
  connect(@CurrentUser() user: any, @Req() req: any, @Body() dto: CalendarConnectDto) {
    return this.calendar.startConnect(actorOf(user, req), dto.returnPath);
  }

  @Patch('google-calendar/:id/settings')
  settings(@CurrentUser() user: any, @Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CalendarSettingsDto) {
    return this.calendar.updateSettings(actorOf(user, req), id, dto);
  }

  @Post('google-calendar/:id/resync')
  resync(@CurrentUser() user: any, @Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.calendar.resync(actorOf(user, req), id);
  }

  @Get('google-calendar/:id/history')
  history(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.calendar.history(userId, id);
  }

  @Post('connections/:id/test')
  test(@CurrentUser() user: any, @Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.test(actorOf(user, req), id);
  }

  @Patch('connections/:id/enabled')
  enabled(@CurrentUser() user: any, @Req() req: any, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetEnabledDto) {
    return this.connections.setEnabled(actorOf(user, req), id, dto.enabled);
  }

  @Delete('connections/:id')
  disconnect(@CurrentUser() user: any, @Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.disconnect(actorOf(user, req), id);
  }
}

/** Browser redirects from OAuth providers and signed webhooks. No session; each request proves itself. */
@ApiTags('Integrations Hub')
@Controller('integrations')
export class IntegrationCallbacksController {
  constructor(
    private readonly calendar: GoogleCalendarService,
    private readonly mcp: McpConnectionsService,
    private readonly whatsapp: WhatsAppCloudService,
  ) {}

  @Get('oauth/google-calendar/callback')
  @ApiExcludeEndpoint()
  async googleCallback(@Query('code') code: string, @Query('state') state: string, @Query('error') error: string, @Res() res: Response) {
    res.redirect(303, await this.calendar.completeConnect({ code, state, error }));
  }

  @Get('oauth/mcp/callback')
  @ApiExcludeEndpoint()
  async mcpCallback(@Query('code') code: string, @Query('state') state: string, @Query('error') error: string, @Res() res: Response) {
    res.redirect(303, await this.mcp.completeOAuth({ code, state, error }));
  }

  @SkipThrottle()
  @Get('webhooks/whatsapp/:id')
  @ApiExcludeEndpoint()
  async waVerify(@Param('id', ParseUUIDPipe) id: string, @Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string, @Res() res: Response) {
    const body = await this.whatsapp.verifyWebhook(id, mode, token, challenge);
    res.status(200).type('text/plain').send(body);
  }

  @SkipThrottle()
  @Post('webhooks/whatsapp/:id')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async waReceive(@Param('id', ParseUUIDPipe) id: string, @Req() req: any, @Headers('x-hub-signature-256') signature: string, @Body() body: any, @Res() res: Response) {
    await this.whatsapp.receiveWebhook(id, req.rawBody, signature, body);
    res.status(200).json({ received: true });
  }
}

/** The Intellix.Bot MCP server: Streamable HTTP, JSON responses, stateless, bearer-token authenticated. */
@ApiTags('Integrations Hub')
@Controller('mcp')
export class McpServerController {
  constructor(private readonly server: McpServerService) {}

  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @Post()
  @ApiOperation({ summary: 'MCP JSON-RPC endpoint (Authorization: Bearer itx_mcp_…)' })
  async post(@Headers('authorization') authorization: string, @Headers('origin') origin: string | undefined, @Body() body: any, @Res() res: Response) {
    // Browsers on other sites must not be able to drive the server with a stolen token (DNS rebinding guidance).
    // If an Origin header is present, ALWAYS require an explicit match in configured CORS_ALLOWED_ORIGINS
    // (fail closed even when CORS_ALLOWED_ORIGINS is empty; non-browser clients send no Origin header).
    const allowed = parseCorsAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS, { throwOnInvalid: false });
    if (origin && !isOriginExplicitlyAllowed(origin, allowed)) {
      res.status(403).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Origin not allowed.' } });
      return;
    }
    const out = await this.server.handle(authorization, body);
    if (out.status === 202 || out.body === null) {
      res.status(202).end();
      return;
    }
    if (out.status === 401) res.setHeader('WWW-Authenticate', 'Bearer realm="intellix-mcp"');
    res.status(out.status).json(out.body);
  }

  @All()
  @ApiExcludeEndpoint()
  other(@Res() res: Response) {
    // No server-initiated streams and no sessions to delete
    res.status(405).setHeader('Allow', 'POST').json({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Method not allowed.' } });
  }
}
