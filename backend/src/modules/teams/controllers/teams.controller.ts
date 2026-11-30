import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { TeamsService } from '../services/teams.service';
import { CreateTeamDto, UpdateTeamDto, AddTeamMemberDto } from '../dto/team.dto';

@ApiTags('Teams')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class TeamsController {
  constructor(private readonly teamsService: TeamsService) {}

  @Post('organizations/:organizationId/teams')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Team in Organization' })
  @ApiResponse({ status: 201, description: 'Team created.' })
  async createTeam(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateTeamDto,
  ) {
    return this.teamsService.createTeam(userId, organizationId, dto);
  }

  @Get('organizations/:organizationId/teams')
  @ApiOperation({ summary: 'List Teams in Organization' })
  @ApiResponse({ status: 200, description: 'Teams list returned.' })
  async listTeams(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.teamsService.listTeams(userId, organizationId);
  }

  @Get('teams/:teamId')
  @ApiOperation({ summary: 'Get Team Details' })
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
  @ApiOperation({ summary: 'Update Team Member Role' })
  async updateTeamMemberRole(
    @CurrentUser('id') userId: string,
    @Param('teamId') teamId: string,
    @Param('memberId') memberId: string,
    @Body('role') role: string,
  ) {
    return this.teamsService.updateTeamMemberRole(userId, teamId, memberId, role);
  }
}
