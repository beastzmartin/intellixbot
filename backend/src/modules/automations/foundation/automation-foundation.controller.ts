import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AutomationFoundationService } from './automation-foundation.service';
import { ValidateAutomationDefinitionDto } from './automation-foundation.dto';

@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AutomationFoundationController {
  constructor(private readonly foundation: AutomationFoundationService) {}

  @Get('workspaces/:workspaceId/automations/capabilities')
  @ApiOperation({
    summary:
      'Automation capabilities this person may configure here, each with availability and reasons',
  })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  capabilities(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.foundation.describeCapabilities(userId, workspaceId);
  }

  @Post('workspaces/:workspaceId/automations/definitions/validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate a workflow definition against the registry, workspace and this person',
  })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  validate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: ValidateAutomationDefinitionDto,
  ) {
    return this.foundation.validateForWorkspace(
      userId,
      workspaceId,
      dto.definition,
      dto.mode || 'CONFIGURE',
      dto.engine || 'STUDIO_V1',
    );
  }

  @Get('automations/:automationId/definition')
  @ApiOperation({
    summary: 'The workflow definition of a rule: published version (stored or converted) and draft',
  })
  @ApiParam({ name: 'automationId', description: 'Automation Rule UUID' })
  definition(
    @CurrentUser('id') userId: string,
    @Param('automationId', ParseUUIDPipe) automationId: string,
  ) {
    return this.foundation.getRuleDefinition(userId, automationId);
  }
}
