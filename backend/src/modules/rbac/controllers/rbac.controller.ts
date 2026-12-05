import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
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
import { RolesService } from '../services/roles.service';
import { ROLE_TEMPLATE_EVALUATION } from '../../hr/hierarchy-graph.helper';
import { CreateRoleDto } from '../dto/create-role.dto';
import { UpdateRoleDto } from '../dto/update-role.dto';
import {
  DuplicateRoleDto,
  AssignRoleMembersDto,
  UpdateMemberPermissionOverridesDto,
} from '../dto/rbac-advanced.dto';

@ApiTags('Roles & Permissions (RBAC)')
@Controller()
export class RbacController {
  constructor(private readonly rolesService: RolesService) {}

  @Get('permissions')
  @ApiOperation({
    summary: 'List Available Platform Permissions',
    description: 'Returns the catalog of all granular, stable platform permissions.',
  })
  @ApiResponse({ status: 200, description: 'Permission catalog retrieved.' })
  async listPermissions() {
    return this.rolesService.listPermissions();
  }

  @Get('permissions/role-evaluation')
  @ApiOperation({ summary: 'Documented evaluation of ORG, WORKSPACE, and DEPARTMENT role templates (HIER-025)' })
  async getRoleEvaluation() {
    return ROLE_TEMPLATE_EVALUATION;
  }

  // --- Organization Roles ---

  @Get('organizations/:organizationId/roles')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List Organization Roles' })
  async listOrganizationRoles(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
  ) {
    return this.rolesService.listOrganizationRoles(userId, organizationId);
  }

  @Post('organizations/:organizationId/roles')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Create Custom Organization Role' })
  async createOrganizationRole(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Body() dto: CreateRoleDto,
  ) {
    return this.rolesService.createOrganizationRole(userId, organizationId, dto);
  }

  @Patch('organizations/:organizationId/roles/:roleId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update Custom Organization Role' })
  async updateOrganizationRole(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('roleId') roleId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rolesService.updateOrganizationRole(userId, organizationId, roleId, dto);
  }

  @Delete('organizations/:organizationId/roles/:roleId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Delete Custom Organization Role' })
  async deleteOrganizationRole(
    @CurrentUser('id') userId: string,
    @Param('organizationId') organizationId: string,
    @Param('roleId') roleId: string,
  ) {
    return this.rolesService.deleteOrganizationRole(userId, organizationId, roleId);
  }

  // --- Workspace Roles ---

  @Get('workspaces/:workspaceId/roles')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'List Workspace Roles' })
  async listWorkspaceRoles(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.rolesService.listWorkspaceRoles(userId, workspaceId);
  }

  @Post('workspaces/:workspaceId/roles')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Create Custom Workspace Role' })
  async createWorkspaceRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateRoleDto,
  ) {
    return this.rolesService.createWorkspaceRole(userId, workspaceId, dto);
  }

  @Patch('workspaces/:workspaceId/roles/:roleId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Update Workspace Role (Custom or Workspace Override)' })
  async updateWorkspaceRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('roleId') roleId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.rolesService.updateWorkspaceRole(userId, workspaceId, roleId, dto);
  }

  @Post('workspaces/:workspaceId/roles/:roleId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Duplicate Workspace Role' })
  async duplicateWorkspaceRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('roleId') roleId: string,
    @Body() dto: DuplicateRoleDto,
  ) {
    return this.rolesService.duplicateWorkspaceRole(userId, workspaceId, roleId, dto);
  }

  @Post('workspaces/:workspaceId/roles/:roleId/reset')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Reset Workspace Role Permissions to System Defaults' })
  async resetWorkspaceRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('roleId') roleId: string,
  ) {
    return this.rolesService.resetWorkspaceRoleToDefault(userId, workspaceId, roleId);
  }

  @Post('workspaces/:workspaceId/roles/:roleId/assign-members')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Assign Workspace Role to Multiple Members' })
  async assignRoleToMembers(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('roleId') roleId: string,
    @Body() dto: AssignRoleMembersDto,
  ) {
    return this.rolesService.assignRoleToMembers(userId, workspaceId, roleId, dto);
  }

  @Delete('workspaces/:workspaceId/roles/:roleId')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Delete Custom Workspace Role' })
  async deleteWorkspaceRole(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('roleId') roleId: string,
  ) {
    return this.rolesService.deleteWorkspaceRole(userId, workspaceId, roleId);
  }

  // --- Member Permission Overrides & Preview ---

  @Get('workspaces/:workspaceId/members/:memberId/effective-permissions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Preview Effective Permissions & Overrides for a Member' })
  async getMemberEffectivePermissions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
  ) {
    return this.rolesService.getMemberEffectivePermissions(userId, workspaceId, memberId);
  }

  @Put('workspaces/:workspaceId/members/:memberId/permission-overrides')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-Auth')
  @ApiOperation({ summary: 'Set Individual Member Permission Overrides' })
  async setMemberPermissionOverrides(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateMemberPermissionOverridesDto,
  ) {
    return this.rolesService.setMemberPermissionOverrides(userId, workspaceId, memberId, dto);
  }
}
