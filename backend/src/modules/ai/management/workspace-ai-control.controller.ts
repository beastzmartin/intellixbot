import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { managedByPlatform } from '../core/ai-managed';
import { RedactAiInternalsInterceptor } from '../core/redact-internals.interceptor';
import { AiAlertsService } from './ai-alerts.service';
import { AiAnalyticsService } from './ai-analytics.service';
import { AiControlAdminService } from './ai-control-admin.service';
import { AiCreditsService } from './ai-credits.service';
import {
  AddonRequestDto,
  BreakdownQueryDto,
  EntriesQueryDto,
  RequestLogQueryDto,
  UsageFilterDto,
} from './ai-control.dto';

/**
 * Workspace AI controls, read-only: `ai.read` sees the workspace's use and charges, anyone else only their own.
 * Provider costs, prices and markups are removed from every response. Configuration belongs to platform
 * administrators; owners and admins may only ask for add-ons.
 */
@ApiTags('AI Control (workspace)')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UseInterceptors(RedactAiInternalsInterceptor)
@Controller('workspaces/:workspaceId/ai/control')
export class WorkspaceAiControlController {
  constructor(
    private readonly admin: AiControlAdminService,
    private readonly analytics: AiAnalyticsService,
    private readonly credits: AiCreditsService,
    private readonly alerts: AiAlertsService,
    private readonly authz: AuthorizationService,
  ) {}

  private manage(userId: string, workspaceId: string) {
    return this.admin.assertWorkspace(userId, workspaceId, 'ai.manage');
  }

  @Get()
  @ApiOperation({
    summary: 'Features with the platform decision, workspace rules, limits, credits and alerts',
  })
  overview(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.admin.workspaceControl(userId, ws);
  }

  @Get('my-limits')
  async myLimits(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
  ) {
    await this.authz.assertPermission(userId, 'ai.use', { workspaceId: ws });
    return this.admin.limitStatus(ws, userId);
  }

  @Get('explain/:userId')
  async explain(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('userId', ParseUUIDPipe) member: string,
  ) {
    await this.manage(userId, ws);
    if (!(await this.admin.isMember(ws, member)))
      throw new ForbiddenException({
        code: 'AI_FORBIDDEN',
        message: 'That person is not a member of this workspace.',
      });
    return this.admin.explain(ws, member);
  }

  // Rules and limits are set by platform administrators only (Super Admin → AI Management → Workspaces)

  @Put('rules')
  @ApiOperation({ summary: 'Refused: AI feature rules are managed by platform administrators' })
  saveRule() {
    throw managedByPlatform();
  }

  @Delete('rules/:id')
  @ApiOperation({ summary: 'Refused: AI feature rules are managed by platform administrators' })
  deleteRule() {
    throw managedByPlatform();
  }

  @Post('limits')
  @ApiOperation({ summary: 'Refused: AI limits are managed by platform administrators' })
  createLimit() {
    throw managedByPlatform();
  }

  @Put('limits/:id')
  @ApiOperation({ summary: 'Refused: AI limits are managed by platform administrators' })
  updateLimit() {
    throw managedByPlatform();
  }

  @Delete('limits/:id')
  @ApiOperation({ summary: 'Refused: AI limits are managed by platform administrators' })
  deleteLimit() {
    throw managedByPlatform();
  }

  // ---- usage: ai.read sees the workspace; others only themselves -----------------------------------------------

  private async scope(userId: string, ws: string, f: UsageFilterDto): Promise<UsageFilterDto> {
    await this.authz.assertPermission(userId, 'workspace.read', { workspaceId: ws });
    const canRead = await this.authz.can(userId, 'ai.read', { workspaceId: ws });
    return { ...f, workspaceId: ws, userId: canRead ? f.userId : userId };
  }

  @Get('usage')
  async usage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: UsageFilterDto,
  ) {
    return this.analytics.totals(await this.scope(userId, ws, q));
  }

  @Get('usage/breakdown')
  async breakdown(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: BreakdownQueryDto,
  ) {
    const { by, limit, ...f } = q;
    if (by === 'workspace')
      throw new ForbiddenException({
        code: 'AI_FORBIDDEN',
        message: 'Not available in a workspace.',
      });
    return this.analytics.breakdown(await this.scope(userId, ws, f), by, limit);
  }

  @Get('requests')
  async requests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: RequestLogQueryDto,
  ) {
    const scoped = await this.scope(userId, ws, q);
    return this.analytics.requests({ ...q, ...scoped });
  }

  // ---- credits & add-ons ----------------------------------------------------------------------------------------

  @Get('credits')
  async credit(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: EntriesQueryDto,
  ) {
    await this.admin.assertWorkspace(userId, ws, 'ai.read');
    return { summary: await this.credits.summary(ws), entries: await this.credits.entries(ws, q) };
  }

  @Get('addons')
  async addons(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    await this.admin.assertWorkspace(userId, ws, 'ai.read');
    return {
      plans: await this.admin.addonPlans(false),
      orders: await this.admin.addonOrders({ workspaceId: ws }),
    };
  }

  @Post('addons/request')
  @ApiOperation({
    summary: 'Ask for an AI add-on; credits arrive when a platform administrator approves it',
  })
  async requestAddon(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: AddonRequestDto,
  ) {
    await this.manage(userId, ws);
    const o = await this.credits.requestAddon(ws, dto.addonPlanId, userId, dto.note);
    return { ...o, creditsNanos: undefined, creditsUsd: Number(o.creditsNanos) / 1e9 };
  }

  @Post('addons/orders/:id/cancel')
  async cancel(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.manage(userId, ws);
    return this.credits.cancelAddon(ws, id, userId);
  }

  @Post('alerts/:id/acknowledge')
  @ApiOperation({ summary: 'Refused: alerts close by themselves or in Super Admin' })
  ack() {
    throw managedByPlatform();
  }
}
