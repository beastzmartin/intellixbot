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
import { OrganizationsService } from '../services/organizations.service';
import { CreateOrganizationDto } from '../dto/create-organization.dto';
import { UpdateOrganizationDto } from '../dto/update-organization.dto';
import { RequireRecentAuth } from '../../auth/guards/recent-auth.guard';
import { TransferOwnershipDto } from '../../workspaces/dto/transfer-ownership.dto';
import { UpdateMemberRoleDto } from '../../workspaces/dto/update-member-role.dto';
import { CreateWorkspaceDto } from '../../workspaces/dto/create-workspace.dto';

@ApiTags('Organizations')
@Controller('organizations')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Organization' })
  @ApiResponse({ status: 201, description: 'Organization created successfully.' })
  async createOrganization(@CurrentUser('id') userId: string, @Body() dto: CreateOrganizationDto) {
    return this.organizationsService.createOrganization(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List User Organizations' })
  @ApiResponse({ status: 200, description: 'User organizations returned.' })
  async listUserOrganizations(@CurrentUser('id') userId: string) {
    return this.organizationsService.listUserOrganizations(userId);
  }

  @Get(':organizationId')
  @ApiOperation({ summary: 'Get Organization Details' })
  async getOrganization(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.getOrganization(userId, organizationId);
  }

  @Patch(':organizationId')
  @ApiOperation({ summary: 'Update Organization Settings' })
  async updateOrganization(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.organizationsService.updateOrganization(userId, organizationId, dto);
  }

  @Post(':organizationId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive Organization' })
  async archiveOrganization(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.archiveOrganization(userId, organizationId);
  }

  @Post(':organizationId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore Organization' })
  async restoreOrganization(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.restoreOrganization(userId, organizationId);
  }

  @Post(':organizationId/transfer-ownership')
  @RequireRecentAuth()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Transfer Organization Ownership' })
  async transferOwnership(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.organizationsService.transferOwnership(userId, organizationId, dto.newOwnerId);
  }

  @Post(':organizationId/leave')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Leave Organization' })
  async leaveOrganization(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.leaveOrganization(userId, organizationId);
  }

  // --- Members ---

  @Get(':organizationId/members')
  @ApiOperation({ summary: 'List Organization Members' })
  async getOrganizationMembers(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.getOrganizationMembers(userId, organizationId);
  }

  @Patch(':organizationId/members/:memberId/role')
  @ApiOperation({ summary: 'Update Member Role in Organization' })
  async updateMemberRole(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberRoleDto,
  ) {
    return this.organizationsService.updateMemberRole(userId, organizationId, memberId, dto.roleId);
  }

  @Post(':organizationId/members/:memberId/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend Organization Member' })
  async suspendMember(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.organizationsService.suspendMember(userId, organizationId, memberId);
  }

  @Post(':organizationId/members/:memberId/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate Suspended Organization Member' })
  async reactivateMember(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.organizationsService.reactivateMember(userId, organizationId, memberId);
  }

  @Delete(':organizationId/members/:memberId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove Member from Organization' })
  async removeMember(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.organizationsService.removeMember(userId, organizationId, memberId);
  }

  @Get(':organizationId/lifecycle/reconcile-preview')
  @ApiOperation({ summary: 'Preview Inactive Organization / Workspace Membership Reconciliation' })
  async previewMembershipReconciliation(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.previewMembershipReconciliation(userId, organizationId);
  }

  @Post(':organizationId/lifecycle/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply Inactive Organization / Workspace Membership Reconciliation' })
  async applyMembershipReconciliation(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.applyMembershipReconciliation(userId, organizationId);
  }

  // --- Organization Workspaces ---

  @Get(':organizationId/workspaces')
  @ApiOperation({ summary: 'List Organization Workspaces' })
  async getOrganizationWorkspaces(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.organizationsService.getOrganizationWorkspaces(userId, organizationId);
  }

  @Post(':organizationId/workspaces')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Workspace in Organization' })
  async createOrganizationWorkspace(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateWorkspaceDto,
  ) {
    return this.organizationsService.createOrganizationWorkspace(userId, organizationId, dto);
  }
}
