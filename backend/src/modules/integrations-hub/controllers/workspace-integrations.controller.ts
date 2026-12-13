import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { ConnectionsService } from '../core/connections.service';
import { HubActor } from '../core/hub-util';
import {
  WhatsAppTestMessageDto,
  ActivityQueryDto,
  AssistantSettingsDto,
  CapabilityUpdateDto,
  CreateMcpTokenDto,
  DecideExecutionDto,
  ExecuteToolDto,
  ExecutionsQueryDto,
  McpServerDto,
  MessagesQueryDto,
  SetEnabledDto,
  SmtpSettingsDto,
  TemplateMappingDto,
  TestEmailDto,
  WhatsAppSettingsDto,
} from '../dto/hub.dto';
import { McpConnectionsService } from '../mcp/mcp-connections.service';
import { McpServerService } from '../mcp/mcp-server.service';
import { ChannelRouterService } from '../messaging/channel-router.service';
import { WhatsAppAssistantSettingsService } from '../messaging/whatsapp-assistant-settings.service';
import { WhatsAppCloudService } from '../messaging/whatsapp-cloud.service';
import { WorkspaceSmtpService } from '../messaging/workspace-smtp.service';

export function actorOf(user: any, req: any): HubActor & { userId: string } {
  return { userId: user.id, label: user.displayName || user.email || 'Member', ip: req?.ip || null };
}

@ApiTags('Integrations Hub')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/integrations')
export class WorkspaceIntegrationsController {
  constructor(
    private readonly connections: ConnectionsService,
    private readonly smtp: WorkspaceSmtpService,
    private readonly whatsapp: WhatsAppCloudService,
    private readonly router: ChannelRouterService,
    private readonly mcp: McpConnectionsService,
    private readonly mcpServer: McpServerService,
    private readonly assistant: WhatsAppAssistantSettingsService,
  ) {}

  // ---- hub ------------------------------------------------------------------------------------------------

  @Get('catalog')
  @ApiOperation({ summary: 'Integrations with availability, rights and connection counts for this workspace' })
  catalog(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.connections.catalog(userId, ws);
  }

  @Get('connections')
  @ApiOperation({ summary: 'Workspace connections (with integrations.read) and your personal connections' })
  list(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.connections.listForWorkspace(userId, ws);
  }

  @Get('activity')
  activity(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Query() q: ActivityQueryDto) {
    return this.connections.activity(userId, ws, q);
  }

  @Get('usage')
  usage(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.connections.usage(userId, ws);
  }

  @Get('connections/:id')
  async one(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.toSafe(await this.connections.loadInWorkspace(userId, ws, id, 'read'));
  }

  @Get('connections/:id/jobs')
  async jobs(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.connections.loadInWorkspace(userId, ws, id, 'read');
    return this.connections.jobsFor(userId, id);
  }

  @Post('connections/:id/test')
  async test(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.connections.loadInWorkspace(user.id, ws, id, 'manage');
    return this.connections.test(actorOf(user, req), id);
  }

  @Patch('connections/:id/enabled')
  async enabled(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetEnabledDto) {
    await this.connections.loadInWorkspace(user.id, ws, id, 'manage');
    return this.connections.setEnabled(actorOf(user, req), id, dto.enabled);
  }

  @Delete('connections/:id')
  @ApiOperation({ summary: 'Disconnect: revokes remote access where possible and erases stored credentials' })
  async disconnect(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.connections.loadInWorkspace(user.id, ws, id, 'manage');
    return this.connections.disconnect(actorOf(user, req), id);
  }

  // ---- SMTP -----------------------------------------------------------------------------------------------

  @Post('smtp')
  createSmtp(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Body() dto: SmtpSettingsDto) {
    return this.smtp.save(actorOf(user, req), ws, dto);
  }

  @Put('smtp/:id')
  updateSmtp(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SmtpSettingsDto) {
    return this.smtp.save(actorOf(user, req), ws, dto, id);
  }

  @Post('smtp/:id/test-email')
  testEmail(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TestEmailDto) {
    return this.smtp.sendTest(actorOf(user, req), ws, id, dto.to);
  }

  // ---- WhatsApp assistant -----------------------------------------------------------------------------------

  @Get('whatsapp-assistant')
  @ApiOperation({ summary: 'WhatsApp assistant: settings, effective status with reasons, and usage' })
  assistantView(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.assistant.view(userId, ws);
  }

  @Patch('whatsapp-assistant')
  @ApiOperation({ summary: 'Change WhatsApp assistant settings (administrators only)' })
  assistantUpdate(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Body() dto: AssistantSettingsDto) {
    return this.assistant.update(actorOf(user, req), ws, dto);
  }

  // ---- WhatsApp -------------------------------------------------------------------------------------------

  @Post('whatsapp')
  createWa(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Body() dto: WhatsAppSettingsDto) {
    return this.whatsapp.save(actorOf(user, req), ws, dto);
  }

  @Put('whatsapp/:id')
  updateWa(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WhatsAppSettingsDto) {
    return this.whatsapp.save(actorOf(user, req), ws, dto, id);
  }

  @Get('whatsapp/:id/webhook')
  @ApiOperation({ summary: 'Callback URL and verify token to paste into the Meta app (administrators only)' })
  waWebhook(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.webhookSetup(userId, ws, id);
  }

  @Post('whatsapp/:id/templates/sync')
  syncTemplates(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.syncTemplates(actorOf(user, req), ws, id);
  }

  @Get('whatsapp/:id/templates')
  templates(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.listTemplates(userId, ws, id);
  }

  @Get('whatsapp/:id/mapping')
  mapping(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.whatsapp.mappingView(userId, ws, id);
  }

  @Post('whatsapp/:id/test-message')
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @ApiOperation({ summary: 'Send one approved template from the workspace\'s own number (never the official sender)' })
  testWhatsApp(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WhatsAppTestMessageDto) {
    return this.whatsapp.sendTestMessage(actorOf(user, req), ws, id, dto);
  }

  @Put('whatsapp/:id/mapping')
  saveMapping(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateMappingDto) {
    return this.whatsapp.saveMapping(actorOf(user, req), ws, id, dto.mappings);
  }

  // ---- message history ------------------------------------------------------------------------------------

  @Get('messages')
  messages(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Query() q: MessagesQueryDto) {
    return this.router.messages(userId, ws, q);
  }

  @Post('messages/:messageId/retry')
  retry(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('messageId', ParseUUIDPipe) mid: string) {
    return this.router.retryMessage(actorOf(user, req), ws, mid);
  }

  // ---- MCP servers ----------------------------------------------------------------------------------------

  @Post('mcp')
  createMcp(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Body() dto: McpServerDto) {
    return this.mcp.save(actorOf(user, req), ws, dto);
  }

  @Put('mcp/:id')
  updateMcp(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: McpServerDto) {
    return this.mcp.save(actorOf(user, req), ws, dto, id);
  }

  @Post('mcp/:id/oauth/start')
  oauthStart(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.mcp.startOAuth(actorOf(user, req), ws, id);
  }

  @Post('mcp/:id/discover')
  discover(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.mcp.discover(actorOf(user, req), ws, id);
  }

  @Get('mcp/:id/capabilities')
  capabilities(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.mcp.capabilities(userId, ws, id);
  }

  @Patch('mcp/:id/capabilities/:capId')
  updateCapability(
    @CurrentUser() user: any,
    @Req() req: any,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('capId', ParseUUIDPipe) capId: string,
    @Body() dto: CapabilityUpdateDto,
  ) {
    return this.mcp.updateCapability(actorOf(user, req), ws, id, capId, dto);
  }

  @Post('mcp/:id/execute')
  @ApiOperation({ summary: 'Run an enabled tool; sensitive tools wait for approval' })
  execute(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExecuteToolDto) {
    return this.mcp.execute(actorOf(user, req), ws, id, dto.tool, dto.arguments || {}, 'USER');
  }

  @Get('mcp-executions')
  executions(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string, @Query() q: ExecutionsQueryDto) {
    return this.mcp.executions(userId, ws, q);
  }

  @Post('mcp-executions/:execId/decision')
  decide(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('execId', ParseUUIDPipe) execId: string, @Body() dto: DecideExecutionDto) {
    return this.mcp.decide(actorOf(user, req), ws, execId, dto.approve, dto.note);
  }

  @Get('mcp-ai-tools')
  @ApiOperation({ summary: 'Connected tools that AI features may offer to you, with their input schemas' })
  aiTools(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.mcp.toolsForAi(userId, ws);
  }

  @Post('mcp/:id/ai-invoke')
  @ApiOperation({ summary: 'Entry point for AI features: same checks as a person, plus approval for any write tool' })
  aiInvoke(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ExecuteToolDto) {
    return this.mcp.execute(actorOf(user, req), ws, id, dto.tool, dto.arguments || {}, 'AI');
  }

  // ---- Intellix.Bot MCP server tokens ---------------------------------------------------------------------

  @Get('mcp-server/tokens')
  tokens(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.mcpServer.listTokens(userId, ws);
  }

  @Post('mcp-server/tokens')
  @ApiOperation({ summary: 'Creates an access token; the token is returned once and never again' })
  createToken(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Body() dto: CreateMcpTokenDto) {
    return this.mcpServer.createToken(actorOf(user, req), ws, dto);
  }

  @Delete('mcp-server/tokens/:tokenId')
  revokeToken(@CurrentUser() user: any, @Req() req: any, @Param('workspaceId', ParseUUIDPipe) ws: string, @Param('tokenId', ParseUUIDPipe) tokenId: string) {
    return this.mcpServer.revokeToken(actorOf(user, req), ws, tokenId);
  }
}
