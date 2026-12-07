import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { AutomationsService } from '../services/automations.service';
import { AutomationStudioService } from '../runtime/automation-studio.service';
import {
  CreateAutomationRuleDto,
  UpdateAutomationRuleDto,
  SimulateAutomationDto,
} from '../dto/automation.dto';

@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AutomationsController {
  constructor(
    private readonly automationsService: AutomationsService,
    private readonly studio: AutomationStudioService,
  ) {}

  /**
   * P8-001: a Studio rule changes status through Studio (definition, Part 7 policy, publish access, schedules and
   * audit), whichever endpoint the client calls. Classic rules keep their behaviour.
   */
  private async setStatus(
    userId: string,
    ruleId: string,
    status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED',
  ) {
    if ((await this.automationsService.engineOf(ruleId)) === 'STUDIO_V1') {
      const r = await this.studio.setStatus(userId, ruleId, { status });
      return { success: true, status: r.status };
    }
    if (status === 'ACTIVE') return this.automationsService.activateRule(userId, ruleId);
    if (status === 'PAUSED') return this.automationsService.pauseRule(userId, ruleId);
    return this.automationsService.archiveRule(userId, ruleId);
  }

  @Post('workspaces/:workspaceId/automations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Automation Rule' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async createRule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAutomationRuleDto,
  ) {
    return this.automationsService.createRule(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/automations')
  @ApiOperation({ summary: 'List all active and paused automation rules for a workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listRules(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
  ) {
    return this.automationsService.listRules(userId, workspaceId, status);
  }

  @Get('automations/:automationId')
  @ApiOperation({ summary: 'Get details and active version of an automation rule' })
  @ApiParam({ name: 'automationId', description: 'Automation Rule UUID' })
  async getRule(@CurrentUser('id') userId: string, @Param('automationId') automationId: string) {
    return this.automationsService.getRule(userId, automationId);
  }

  @Patch('automations/:automationId')
  @ApiOperation({ summary: 'Update an automation rule (creates a new version)' })
  @ApiParam({ name: 'automationId', description: 'Automation Rule UUID' })
  async updateRule(
    @CurrentUser('id') userId: string,
    @Param('automationId') automationId: string,
    @Body() dto: UpdateAutomationRuleDto,
  ) {
    return this.automationsService.updateRule(userId, automationId, dto);
  }

  @Post('automations/:automationId/activate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Activate an automation rule' })
  async activateRule(
    @CurrentUser('id') userId: string,
    @Param('automationId') automationId: string,
  ) {
    return this.setStatus(userId, automationId, 'ACTIVE');
  }

  @Post('automations/:automationId/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause an automation rule' })
  async pauseRule(@CurrentUser('id') userId: string, @Param('automationId') automationId: string) {
    return this.setStatus(userId, automationId, 'PAUSED');
  }

  @Post('automations/:automationId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive an automation rule' })
  async archiveRule(
    @CurrentUser('id') userId: string,
    @Param('automationId') automationId: string,
  ) {
    return this.setStatus(userId, automationId, 'ARCHIVED');
  }

  @Post('automations/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Simulate rule evaluation on a sample task without side effects' })
  async simulateRule(@CurrentUser('id') userId: string, @Body() dto: SimulateAutomationDto) {
    return this.automationsService.simulateRule(userId, dto);
  }

  @Get('automations/:automationId/executions')
  @ApiOperation({ summary: 'Get execution history log for an automation rule' })
  @ApiParam({ name: 'automationId', description: 'Automation Rule UUID' })
  async getExecutions(
    @CurrentUser('id') userId: string,
    @Param('automationId') automationId: string,
  ) {
    return this.automationsService.getExecutions(userId, automationId);
  }
}
