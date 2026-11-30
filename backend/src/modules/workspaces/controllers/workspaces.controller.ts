import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { WorkspacesService } from '../services/workspaces.service';
import { CreateWorkspaceDto } from '../dto/create-workspace.dto';
import { UpdateWorkspaceDto } from '../dto/update-workspace.dto';
import { RequireRecentAuth } from '../../auth/guards/recent-auth.guard';
import { TransferOwnershipDto } from '../dto/transfer-ownership.dto';
import { UpdateMemberRoleDto } from '../dto/update-member-role.dto';
import {
  PermanentDeleteWorkspaceDto,
  DuplicateWorkspaceDto,
  UpdateWorkspaceSettingsDto,
  UpdateMemberProfileDto,
  UpdateMemberModuleAccessDto,
  ConvertGuestMemberDto,
  CreateWorkspaceIdeaDto,
  UpdateWorkspaceIdeaDto,
  RemoveOrDeactivateMemberDto,
  BulkMemberActionDto,
  UpdateSubscriptionDto,
} from '../dto/workspace-management.dto';

@ApiTags('Workspaces')
@Controller('workspaces')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Workspace' })
  @ApiResponse({ status: 201, description: 'Workspace created successfully.' })
  async createWorkspace(@CurrentUser('id') userId: string, @Body() dto: CreateWorkspaceDto) {
    return this.workspacesService.createWorkspace(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List Accessible Workspaces' })
  @ApiResponse({ status: 200, description: 'Accessible workspaces returned.' })
  async listWorkspaces(@CurrentUser('id') userId: string) {
    return this.workspacesService.listWorkspaces(userId);
  }

  @Get(':workspaceId')
  @ApiOperation({ summary: 'Get Workspace Details' })
  async getWorkspace(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.workspacesService.getWorkspace(userId, workspaceId);
  }

  @Patch(':workspaceId')
  @ApiOperation({ summary: 'Update Workspace Metadata & Branding' })
  async updateWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspacesService.updateWorkspace(userId, workspaceId, dto);
  }

  @Post(':workspaceId/branding/logo/upload')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload Workspace Branding Logo to Active Storage Provider' })
  async uploadBrandingLogo(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @UploadedFile() file: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach an image under form field "file".' });
    }
    return this.workspacesService.uploadBrandingLogo(userId, workspaceId, file);
  }

  @Post(':workspaceId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive Workspace' })
  async archiveWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.archiveWorkspace(userId, workspaceId);
  }

  @Post(':workspaceId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore Workspace' })
  async restoreWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.restoreWorkspace(userId, workspaceId);
  }

  @Post(':workspaceId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate Workspace Configurations Without Copying People, Clients, or Private Data' })
  async duplicateWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: DuplicateWorkspaceDto,
  ) {
    return this.workspacesService.duplicateWorkspace(userId, workspaceId, dto);
  }

  @Delete(':workspaceId')
  @RequireRecentAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permanently Delete Workspace (Owner Only with Confirmation)' })
  async permanentDeleteWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PermanentDeleteWorkspaceDto,
  ) {
    return this.workspacesService.permanentDeleteWorkspace(userId, workspaceId, dto);
  }

  @Post(':workspaceId/transfer-ownership')
  @RequireRecentAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Transfer Workspace Supreme Ownership' })
  async transferOwnership(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.workspacesService.transferOwnership(userId, workspaceId, dto.newOwnerId);
  }

  @Post(':workspaceId/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Voluntarily Leave Workspace' })
  async leaveWorkspace(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.leaveWorkspace(userId, workspaceId);
  }

  // --- Workspace Overview & Settings ---

  @Get(':workspaceId/overview')
  @ApiOperation({ summary: 'Get Real-Time Workspace Overview & Statistics' })
  async getWorkspaceOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.getWorkspaceOverview(userId, workspaceId);
  }

  @Get(':workspaceId/settings')
  @ApiOperation({ summary: 'Get Comprehensive Workspace Settings' })
  async getWorkspaceSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.getWorkspaceSettings(userId, workspaceId);
  }

  @Patch(':workspaceId/settings')
  @ApiOperation({ summary: 'Update Workspace Settings' })
  async updateWorkspaceSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateWorkspaceSettingsDto,
  ) {
    return this.workspacesService.updateWorkspaceSettings(userId, workspaceId, dto);
  }

  @Post(':workspaceId/settings/module-impact')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Preview Dependency Impact Before Disabling Workspace Modules' })
  async getModuleDisableImpact(
    @Param('workspaceId') workspaceId: string,
    @Body() body: { enabledModules: string[] },
  ) {
    return this.workspacesService.getModuleDisableImpact(workspaceId, body.enabledModules || []);
  }

  // --- Billing & Subscription ---

  @Get(':workspaceId/subscription')
  @ApiOperation({ summary: 'Get Workspace Subscription, Limits, Usage & Invoices' })
  async getWorkspaceSubscription(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.getWorkspaceSubscription(userId, workspaceId);
  }

  @Patch(':workspaceId/subscription')
  @RequireRecentAuth()
  @ApiOperation({ summary: 'Update Workspace Subscription Plan & Billing Metadata' })
  async updateWorkspaceSubscription(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.workspacesService.updateWorkspaceSubscription(userId, workspaceId, dto);
  }

  // --- Workspace Members Endpoints ---

  @Get(':workspaceId/members')
  @ApiOperation({ summary: 'List Workspace Members with Employee & Department Info' })
  async getMembers(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('roleId') roleId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('excludeExternalClients') excludeExternalClients?: string,
  ) {
    return this.workspacesService.getMembers(userId, workspaceId, {
      status,
      search,
      roleId,
      departmentId,
      excludeExternalClients: excludeExternalClients === 'true',
    });
  }

  @Patch(':workspaceId/members/:memberId')
  @ApiOperation({ summary: 'Edit Workspace Member & Employee Profile' })
  async updateMemberProfile(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberProfileDto,
  ) {
    return this.workspacesService.updateMemberProfile(userId, workspaceId, memberId, dto);
  }

  @Patch(':workspaceId/members/:memberId/role')
  @ApiOperation({ summary: 'Update Member Role in Workspace' })
  async updateMemberRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.workspacesService.updateMemberRole(userId, workspaceId, memberId, dto.roleId);
  }

  @Post(':workspaceId/members/bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Execute Bulk Member Action' })
  async bulkMemberAction(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkMemberActionDto,
  ) {
    return this.workspacesService.bulkMemberAction(userId, workspaceId, dto);
  }

  @Post(':workspaceId/members/:memberId/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend Workspace Member' })
  async suspendMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.workspacesService.suspendMember(userId, workspaceId, memberId);
  }

  @Post(':workspaceId/members/:memberId/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate Suspended/Deactivated Workspace Member' })
  async reactivateMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.workspacesService.reactivateMember(userId, workspaceId, memberId);
  }

  @Post(':workspaceId/members/:memberId/deactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate Workspace Member with Optional Task/Project Reassignment' })
  async deactivateMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto?: RemoveOrDeactivateMemberDto,
  ) {
    return this.workspacesService.deactivateMember(userId, workspaceId, memberId, dto);
  }

  @Delete(':workspaceId/members/:memberId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove Member from Workspace Preserving History' })
  async removeMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto?: RemoveOrDeactivateMemberDto,
  ) {
    return this.workspacesService.removeMember(userId, workspaceId, memberId, dto);
  }

  @Get(':workspaceId/members/:memberId/impact')
  @ApiOperation({ summary: 'Preview Offboarding Impact Summary Before Member Removal/Deactivation' })
  async getMemberOffboardingImpact(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.workspacesService.getMemberOffboardingImpact(userId, workspaceId, memberId);
  }

  @Put(':workspaceId/members/:memberId/module-access')
  @ApiOperation({ summary: 'Configure Per-Member Module Access Overrides' })
  async updateMemberModuleAccess(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberModuleAccessDto,
  ) {
    return this.workspacesService.updateMemberModuleAccess(userId, workspaceId, memberId, dto);
  }

  @Post(':workspaceId/members/:memberId/convert-guest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Convert Guest or Project Collaborator to Regular Workspace Employee/Member' })
  async convertGuestToMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: ConvertGuestMemberDto,
  ) {
    return this.workspacesService.convertGuestToMember(userId, workspaceId, memberId, dto);
  }

  @Get(':workspaceId/ideas')
  @ApiOperation({ summary: 'List Workspace Ideas' })
  async listIdeas(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
  ) {
    return this.workspacesService.listIdeas(userId, workspaceId, status);
  }

  @Post(':workspaceId/ideas')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Workspace Idea' })
  async createIdea(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateWorkspaceIdeaDto,
  ) {
    return this.workspacesService.createIdea(userId, workspaceId, dto);
  }

  @Patch(':workspaceId/ideas/:ideaId')
  @ApiOperation({ summary: 'Update Workspace Idea' })
  async updateIdea(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('ideaId') ideaId: string,
    @Body() dto: UpdateWorkspaceIdeaDto,
  ) {
    return this.workspacesService.updateIdea(userId, workspaceId, ideaId, dto);
  }

  @Delete(':workspaceId/ideas/:ideaId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Workspace Idea' })
  async deleteIdea(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('ideaId') ideaId: string,
  ) {
    return this.workspacesService.deleteIdea(userId, workspaceId, ideaId);
  }

  @Get(':workspaceId/permissions')
  @ApiOperation({ summary: 'Get User Effective Permissions in Workspace' })
  async getWorkspacePermissions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.getWorkspacePermissions(userId, workspaceId);
  }

  @Get(':workspaceId/permission-matrix')
  @ApiOperation({ summary: 'Get Full Effective Permission Matrix (with Scopes) in Workspace' })
  async getWorkspacePermissionMatrix(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.workspacesService.getWorkspacePermissionMatrix(userId, workspaceId);
  }
}
