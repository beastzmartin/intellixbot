import { Body, Get, Param, ParseUUIDPipe, Post, Put, Query, Controller, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Admin, AdminContext, Can, PlatformController } from '../../saas/platform/platform-admin.guard';
import { AssistantLimitsDto, AssistantPauseDto, PlatformConnectionsQueryDto, PolicyUpdateDto, ReasonDto } from '../dto/hub.dto';
import { WhatsAppAssistantMonitorService } from '../messaging/whatsapp-assistant-monitor.service';
import { WhatsAppAssistantSettingsService } from '../messaging/whatsapp-assistant-settings.service';
import { WhatsAppInboundService } from '../messaging/whatsapp-inbound.service';
import { HubPlatformService } from '../platform/hub-platform.service';

@ApiTags('Platform Integrations Hub')
@PlatformController()
@Controller('platform/integrations-hub')
export class PlatformHubController {
  constructor(
    private readonly hub: HubPlatformService,
    private readonly whatsappInbound: WhatsAppInboundService,
    private readonly assistantMonitor: WhatsAppAssistantMonitorService,
    private readonly assistantSettings: WhatsAppAssistantSettingsService,
  ) {}

  @Get('whatsapp-assistant')
  @Can('integrations.read')
  @ApiOperation({ summary: 'WhatsApp assistant health, queue, drafts, replies and limits (no message content)' })
  assistantOverview(@Query('days') days?: string) {
    return this.assistantMonitor.overview(Math.min(90, Math.max(1, Number(days) || 7)));
  }

  @Put('whatsapp-assistant/pause')
  @Can('integrations.manage')
  @ApiOperation({ summary: 'Stop or resume the WhatsApp assistant everywhere, without a restart' })
  assistantPause(@Admin() a: AdminContext, @Body() dto: AssistantPauseDto) {
    return this.assistantSettings.setPaused(a, dto.paused, dto.reason);
  }

  @Put('whatsapp-assistant/limits')
  @Can('integrations.manage')
  @ApiOperation({ summary: 'Set the WhatsApp assistant limits that apply to every workspace' })
  assistantLimits(@Admin() a: AdminContext, @Body() dto: AssistantLimitsDto) {
    return this.assistantSettings.setLimits(a, dto);
  }

  @Get('whatsapp-inbound')
  @Can('integrations.read')
  @ApiOperation({ summary: 'Platform WhatsApp webhook URL, setup state and recent inbound events (test view)' })
  whatsappInboundOverview() {
    return this.whatsappInbound.adminOverview();
  }

  @Get('whatsapp-inbound/media/:mediaId')
  @Can('integrations.read')
  @ApiOperation({ summary: 'Stream a WhatsApp inbound media file (audio/image/doc) for admin testing' })
  async whatsappInboundMedia(@Param('mediaId') mediaId: string, @Res() res: Response) {
    const { buffer, contentType } = await this.whatsappInbound.fetchMedia(mediaId);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(buffer);
  }

  @Get('overview')
  @Can('integrations.read')
  @ApiOperation({ summary: 'Connections, usage, errors, cost and queue health per integration' })
  overview(@Query('days') days?: string) {
    return this.hub.overview(Math.min(90, Math.max(1, Number(days) || 30)));
  }

  @Get('policies')
  @Can('integrations.read')
  policies() {
    return this.hub.policies();
  }

  @Put('policies/:key')
  @Can('integrations.manage')
  updatePolicy(@Admin() a: AdminContext, @Param('key') key: string, @Body() dto: PolicyUpdateDto) {
    return this.hub.updatePolicy(a, key, dto);
  }

  @Get('connections')
  @Can('integrations.read')
  connections(@Query() q: PlatformConnectionsQueryDto) {
    return this.hub.connectionsList(q);
  }

  @Post('connections/:id/pause')
  @Can('integrations.manage')
  pause(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto) {
    return this.hub.suspendConnection(a, id, dto.reason);
  }

  @Get('jobs')
  @Can('jobs.read')
  jobs(@Query('status') status?: string, @Query('kind') kind?: string) {
    return this.hub.jobsList({ status, kind });
  }

  @Post('jobs/:id/retry')
  @Can('jobs.manage')
  retryJob(@Admin() a: AdminContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.hub.retryJob(a, id);
  }
}
