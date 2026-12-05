import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { TeamsService } from '../services/teams.service';
import {
  CreateTeamDto,
  UpdateTeamDto,
  AddTeamMemberDto,
  UpdateTeamMemberRoleDto,
  BackfillTeamsDto,
  RollbackTeamMigrationDto,
} from '../dto/team.dto';

@ApiTags('Teams')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Post('workspaces/:workspaceId/teams')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Workspace-Linked Team (optionally bound to a department)' })
  @ApiResponse({ status: 201, description: 'Workspace team created.' })
  async createWorkspaceTeam(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teamsService.createWorkspaceTeam(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/teams')
  @ApiOperation({ summary: 'List Teams Linked to Workspace (enforces PRIVATE team isolation)' })
  @ApiResponse({ status: 200, description: 'Workspace teams list returned.' })
  async listWorkspaceTeams(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.teamsService.listWorkspaceTeams(userId, workspaceId);
  }

  @Post('organizations/:organizationId/teams')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Team in Organization (optionally workspace-linked)' })
  @ApiResponse({ status: 201, description: 'Team created.' })
  async createTeam(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teamsService.createTeam(userId, organizationId, dto);
  }

  @Get('organizations/:organizationId/teams')
  @ApiOperation({ summary: 'List Teams in Organization (optional workspaceId filter)' })
  @ApiResponse({ status: 200, description: 'Teams list returned.' })
  async listTeams(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.teamsService.listTeams(userId, organizationId, workspaceId);
  }

  @Get('organizations/:organizationId/teams/scope-policy')
  @ApiOperation({ summary: 'Documented TEAM vs DEPARTMENT action scope matrix' })
  async getScopePolicy(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.teamsService.getScopePolicySummary(userId, organizationId);
  }

  @Get('organizations/:organizationId/teams/migration-preview')
  @ApiOperation({ summary: 'Read-only preview of legacy org-only teams and ambiguous exceptions' })
  async previewLegacyMigration(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.teamsService.previewLegacyTeamMigration(userId, organizationId);
  }

  @Post('organizations/:organizationId/teams/migration-backfill')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently backfill unambiguous org-only teams and explicit mappings to workspaces' })
  async backfillLegacyMigration(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: BackfillTeamsDto,
  ) {
    return this.teamsService.backfillLegacyTeams(userId, organizationId, dto);
  }

  @Post('organizations/:organizationId/teams/migration-rollback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Rollback a specific team backfill batch back to org-only unmapped teams' })
  async rollbackLegacyMigration(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: RollbackTeamMigrationDto,
  ) {
    return this.teamsService.rollbackLegacyTeamMigration(userId, organizationId, dto);
  }

  @Get('teams/:teamId')
  @ApiOperation({ summary: 'Get Team Details (enforces PRIVATE team access)' })
  async getTeam(@CurrentUser('id') userId: string, @Param('teamId') teamId: string) {
    return this.teamsService.getTeam(userId, teamId);
  }

  @Patch('teams/:teamId')
  @ApiOperation({ summary: 'Update Team' })
  async updateTeam(
    @CurrentUser('id') userId: string,
    @Param('teamId') teamId: string,
    @Body() dto: UpdateTeamDto,
  ) {
    return this.teamsService.updateTeam(userId, teamId, dto);
  }

  @Post('teams/:teamId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive Team' })
  async archiveTeam(@CurrentUser('id') userId: string, @Param('teamId') teamId: string) {
    return this.teamsService.archiveTeam(userId, teamId);
  }

  @Post('teams/:teamId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore Team' })
  async restoreTeam(@CurrentUser('id') userId: string, @Param('teamId') teamId: string) {
    return this.teamsService.restoreTeam(userId, teamId);
  }

  @Post('teams/:teamId/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add Member to Team' })
  async addTeamMember(
    @CurrentUser('id') userId: string,
    @Param('teamId') teamId: string,
    @Body() dto: AddTeamMemberDto,
  ) {
    return this.teamsService.addTeamMember(userId, teamId, dto);
  }

  @Delete('teams/:teamId/members/:memberId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove Member from Team' })
  async removeTeamMember(
    @CurrentUser('id') userId: string,
    @Param('teamId') teamId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.teamsService.removeTeamMember(userId, teamId, memberId);
  }

  @Patch('teams/:teamId/members/:memberId/role')
  @ApiOperation({ summary: 'Update Team Member Role (validated LEADER | MEMBER)' })
  async updateTeamMemberRole(
    @CurrentUser('id') userId: string,
    @Param('teamId') teamId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateTeamMemberRoleDto,
  ) {
    return this.teamsService.updateTeamMemberRole(userId, teamId, memberId, dto.role);
  }
}
