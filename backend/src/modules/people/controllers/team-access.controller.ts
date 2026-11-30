import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { UpdateTeamAccessDto } from '../dto/team-access.dto';
import { TeamAccessService } from '../services/team-access.service';

@ApiTags('Team Access')
@ApiBearerAuth('JWT-Auth')
@UseGuards(JwtAuthGuard)
@Controller('workspaces/:workspaceId/team-access')
export class TeamAccessController {
  constructor(private readonly service: TeamAccessService) {}

  @Get()
  @ApiOperation({ summary: 'Read Which Sections And Projects The Team Can Open' })
  get(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.service.get(userId, workspaceId);
  }

  @Put()
  @ApiOperation({ summary: 'Change Which Sections And Projects The Team Can Open' })
  update(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateTeamAccessDto,
  ) {
    return this.service.update(userId, workspaceId, dto);
  }

  @Get('members/:memberId')
  @ApiOperation({ summary: 'Preview What One Member Can Open And Why' })
  member(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.service.member(userId, workspaceId, memberId);
  }
}
