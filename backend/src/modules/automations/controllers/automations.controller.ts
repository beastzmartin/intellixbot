import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import {
  AnalyticsQueryDto,
  CreateCredentialDto,
  ResolveStepDto,
  AutomationRuleQueryDto,
  AutomationRunQueryDto,
  CreateAutomationRuleDto,
  PublishAutomationRuleDto,
  TestAutomationRuleDto,
  UpdateAutomationRuleDto,
} from '../dto/automation.dto';
import { AutomationRulesService } from '../services/automation-rules.service';

/** Automation Studio Quick Rules (DEC-301). Every route is workspace-scoped and permission-checked in the service. */
@ApiTags('Automation Studio')
@Controller('workspaces/:workspaceId/automations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AutomationsController {
  constructor(private readonly rules: AutomationRulesService) {}

  @Get('catalog')
  @ApiOperation({ summary: 'Triggers, actions, fields and operators (with availability)' })
  catalog() {
    return this.rules.catalog();
  }

  @Get('examples')
  @ApiOperation({ summary: 'Starter rules' })
  examples() {
    return this.rules.examples();
  }

  @Get('options')
  @ApiOperation({ summary: 'Members, statuses, task lists and departments for the editor' })
  options(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.rules.options(u, w);
  }

  @Get('runs')
  @ApiOperation({ summary: 'Run history' })
  runs(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Query() q: AutomationRunQueryDto,
  ) {
    return this.rules.runs(u, w, q);
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Execution and messaging analytics from real run data' })
  analytics(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Query() q: AnalyticsQueryDto,
  ) {
    return this.rules.analytics(u, w, q);
  }

  @Get('usage')
  @ApiOperation({ summary: 'Plan usage: rules, rules on, runs this month' })
  usage(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.rules.usage(u, w);
  }

  @Get('credentials')
  credentials(@CurrentUser('id') u: string, @Param('workspaceId', ParseUUIDPipe) w: string) {
    return this.rules.credentials(u, w);
  }

  @Post('credentials')
  @ApiOperation({ summary: 'Store a webhook credential (sealed; the value is never returned)' })
  createCredential(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: CreateCredentialDto,
  ) {
    return this.rules.createCredential(u, w, dto);
  }

  @Delete('credentials/:credentialId')
  deleteCredential(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('credentialId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.deleteCredential(u, w, id);
  }

  @Get('audience/teams/:teamId')
  @ApiOperation({ summary: 'Who a team-wide message would reach' })
  audience(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
  ) {
    return this.rules.audiencePreview(u, w, teamId);
  }

  @Post('runs/:runId/steps/:index/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retry a failed step, or settle one with an unknown outcome' })
  resolveStep(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('index') index: string,
    @Body() dto: ResolveStepDto,
  ) {
    return this.rules.resolveStep(u, w, runId, Number(index), dto.decision, Boolean(dto.confirmed));
  }

  @Get('runs/:runId')
  @ApiOperation({ summary: 'One run with conditions and action timeline' })
  run(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('runId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.run(u, w, id);
  }

  @Get()
  @ApiOperation({ summary: 'Rules with counts' })
  list(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Query() q: AutomationRuleQueryDto,
  ) {
    return this.rules.list(u, w, q);
  }

  @Post()
  @ApiOperation({ summary: 'Create a switched-off draft (optionally from an example)' })
  create(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Body() dto: CreateAutomationRuleDto,
  ) {
    return this.rules.create(u, w, {
      name: dto.name || '',
      description: dto.description,
      definition: dto.definition,
      exampleId: dto.exampleId,
    });
  }

  @Get(':ruleId')
  get(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.get(u, w, id);
  }

  @Patch(':ruleId')
  @ApiOperation({ summary: 'Save the draft (the live version is unchanged until published)' })
  update(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAutomationRuleDto,
  ) {
    return this.rules.update(u, w, id, dto);
  }

  @Get(':ruleId/versions')
  versions(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.versions(u, w, id);
  }

  @Get(':ruleId/webhook')
  webhook(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.webhookView(u, w, id);
  }

  @Post(':ruleId/webhook')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Create the incoming webhook or rotate its secret (secret returned once)',
  })
  webhookIssue(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.webhookIssue(u, w, id);
  }

  @Post(':ruleId/publish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate and publish the draft as a new version' })
  publish(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
    @Body() dto: PublishAutomationRuleDto,
  ) {
    return this.rules.publish(u, w, id, Boolean(dto.activate));
  }

  @Post(':ruleId/activate')
  @HttpCode(HttpStatus.OK)
  activate(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.activate(u, w, id);
  }

  @Post(':ruleId/pause')
  @HttpCode(HttpStatus.OK)
  pause(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.pause(u, w, id);
  }

  @Post(':ruleId/duplicate')
  duplicate(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.duplicate(u, w, id);
  }

  @Post(':ruleId/test')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dry run without side effects' })
  test(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
    @Body() dto: TestAutomationRuleDto,
  ) {
    return this.rules.test(u, w, id, dto);
  }

  @Post(':ruleId/archive')
  @HttpCode(HttpStatus.OK)
  archive(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.archive(u, w, id);
  }

  @Post(':ruleId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.restore(u, w, id);
  }

  @Delete(':ruleId')
  remove(
    @CurrentUser('id') u: string,
    @Param('workspaceId', ParseUUIDPipe) w: string,
    @Param('ruleId', ParseUUIDPipe) id: string,
  ) {
    return this.rules.remove(u, w, id);
  }
}
