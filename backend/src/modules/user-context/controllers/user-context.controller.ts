import {
  Controller,
  Get,
  Post,
  Put,
  Param,
  Body,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsBoolean, IsIn, IsInt, IsObject, IsString, IsArray, Min } from 'class-validator';
import { IsEntityId } from '../../../common/dto/id-validators';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { User } from '@prisma/client';
import { verifiedIdentity } from '../../../common/utils/invitation-recipient.util';
import { UserContextService } from '../services/user-context.service';
import { InvitationsService } from '../../invitations/services/invitations.service';

export class SwitchWorkspaceDto {
  @IsEntityId()
  @IsNotEmpty()
  workspaceId!: string;

  @ApiPropertyOptional({ enum: ['tasks', 'attendance', 'hrms'] })
  @IsString()
  @IsIn(['tasks', 'attendance', 'hrms'])
  @IsOptional()
  lastModule?: string;

  @IsString()
  @IsOptional()
  preferredDashboard?: string;

  @IsOptional()
  @IsObject()
  navigationPrefs?: Record<string, any>;
}

export class UpdateWorkspacePreferenceDto {
  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsBoolean()
  @IsOptional()
  isPinned?: boolean;

  @IsInt()
  @Min(0)
  @IsOptional()
  sortOrder?: number;

  @ApiPropertyOptional({ enum: ['tasks', 'attendance', 'hrms'] })
  @IsString()
  @IsIn(['tasks', 'attendance', 'hrms'])
  @IsOptional()
  lastModule?: string;

  @IsString()
  @IsOptional()
  preferredDashboard?: string;

  @IsOptional()
  @IsObject()
  navigationPrefs?: Record<string, any>;
}

export class ReorderWorkspacesDto {
  @IsArray()
  @IsEntityId({ each: true })
  orderedWorkspaceIds!: string[];
}

@ApiTags('User Context & Workspace Switching')
@Controller('me')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class UserContextController {
  constructor(
    private readonly userContextService: UserContextService,
    private readonly invitationsService: InvitationsService,
  ) {}

  @Get('context')
  @ApiOperation({
    summary: 'Get Authenticated User Complete Context',
    description:
      'Returns active context, personal workspace, accessible organizations, accessible workspaces, module access, favorites/recent states, permissions, and pending invitations for workspace switching.',
  })
  @ApiResponse({ status: 200, description: 'Context snapshot returned.' })
  async getContext(
    @CurrentUser() user: User,
  ) {
    return this.userContextService.getContext(user.id, verifiedIdentity(user).phone);
  }

  @Post('context/switch-workspace')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Switch Active Workspace and Persist Preference' })
  async switchWorkspace(
    @CurrentUser('id') userId: string,
    @Body() dto: SwitchWorkspaceDto,
  ) {
    return this.userContextService.switchWorkspace(userId, dto.workspaceId, dto.lastModule);
  }

  @Put('workspaces/:workspaceId/preference')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle Favorite, Pinned, or Order Preference for Workspace' })
  async updateWorkspacePreference(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspacePreferenceDto,
  ) {
    return this.userContextService.updateWorkspaceUserState(userId, workspaceId, dto);
  }

  @Put('workspaces/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder Workspaces in Switcher' })
  async reorderWorkspaces(
    @CurrentUser('id') userId: string,
    @Body() dto: ReorderWorkspacesDto,
  ) {
    return this.userContextService.reorderWorkspaces(userId, dto.orderedWorkspaceIds);
  }

  @Get('my-work')
  @ApiOperation({ summary: 'List Authenticated User Assigned Tasks Across Authorized Workspaces' })
  async getGlobalMyWork(
    @CurrentUser('id') userId: string,
    @Query('workspaceIds') workspaceIds?: string,
  ) {
    const ids = workspaceIds ? workspaceIds.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    return this.userContextService.getGlobalMyWork(userId, ids);
  }

  @Get('organizations')
  @ApiOperation({ summary: 'List Accessible Organizations for Current User' })
  async getOrganizations(@CurrentUser('id') userId: string) {
    return this.userContextService.getOrganizations(userId);
  }

  @Get('workspaces')
  @ApiOperation({ summary: 'List Accessible Workspaces for Current User' })
  async getWorkspaces(@CurrentUser('id') userId: string) {
    return this.userContextService.getWorkspaces(userId);
  }

  @Get('dashboards/resolve')
  @ApiOperation({ summary: 'Resolve authorized dashboards and active perspective for workspace' })
  async resolveDashboards(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId: string,
    @Query('view') view?: string,
  ) {
    return this.userContextService.resolveDashboards(userId, workspaceId, view);
  }

  @Get('invitations')
  @ApiOperation({ summary: 'List Pending Invitations for Current User Verified Phone or Email' })
  async getPendingInvitations(
    @CurrentUser() user: User,
  ) {
    const verified = verifiedIdentity(user);
    return this.invitationsService.getPendingInvitationsForUser(
      verified.phone,
      verified.email || undefined,
    );
  }
}
