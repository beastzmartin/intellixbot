import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Session, User } from '@prisma/client';
import { CurrentSession } from '../decorators/current-session.decorator';
import { CurrentUser } from '../decorators/current-user.decorator';
import { WorkspaceAuthPolicyDto } from '../dto/multi-login.dto';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { RequireRecentAuth } from '../guards/recent-auth.guard';
import { WorkspaceAuthPolicyAdminService } from '../services/workspace-auth-policy-admin.service';

@ApiTags('Workspaces')
@Controller('workspaces/:workspaceId/auth-policy')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class WorkspaceAuthPolicyController {
  constructor(private readonly policies: WorkspaceAuthPolicyAdminService) {}

  @Get()
  @ApiOperation({ summary: 'Get Workspace Sign-In Policy' })
  get(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.policies.get(userId, workspaceId);
  }

  @Get('status')
  @ApiOperation({ summary: 'Check Own Session Against Workspace Sign-In Policy' })
  status(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.policies.status(user, session, workspaceId);
  }

  @Put()
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Update Workspace Sign-In Policy' })
  update(
    @CurrentUser() user: User,
    @CurrentSession() session: Session,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: WorkspaceAuthPolicyDto,
  ) {
    return this.policies.update(user, session, workspaceId, dto);
  }
}
