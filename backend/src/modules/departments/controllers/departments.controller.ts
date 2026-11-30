import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { DepartmentsService } from '../services/departments.service';
import {
  CreateDepartmentDto,
  UpdateDepartmentDto,
  AddDepartmentMemberDto,
  UpdateDepartmentMemberRoleDto,
  AssignDepartmentManagerDto,
  DepartmentQueryDto,
} from '../dto/department.dto';

@ApiTags('Departments')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Post('workspaces/:workspaceId/departments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new department in workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiResponse({ status: 201, description: 'Department successfully created.' })
  async createDepartment(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateDepartmentDto,
  ) {
    return this.departmentsService.createDepartment(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/departments/summary-stats')
  @ApiOperation({ summary: 'Get department header summary statistics' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async getSummaryStats(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.departmentsService.getSummaryStats(userId, workspaceId);
  }

  @Get('workspaces/:workspaceId/departments')
  @ApiOperation({ summary: 'List departments with task progress metrics and member counts' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listDepartments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() dto: DepartmentQueryDto,
  ) {
    return this.departmentsService.listDepartments(userId, workspaceId, dto);
  }

  @Get('departments/:departmentId')
  @ApiOperation({ summary: 'Get full department details with hierarchy and task stats' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async getDepartment(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.getDepartment(userId, departmentId);
  }

  @Patch('departments/:departmentId')
  @ApiOperation({ summary: 'Update department details, parent, icon, or manager' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async updateDepartment(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
    @Body() dto: UpdateDepartmentDto,
  ) {
    return this.departmentsService.updateDepartment(userId, departmentId, dto);
  }

  @Post('departments/:departmentId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive department' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async archiveDepartment(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.archiveDepartment(userId, departmentId);
  }

  @Post('departments/:departmentId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore archived department' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async restoreDepartment(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.restoreDepartment(userId, departmentId);
  }

  @Delete('departments/:departmentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft delete department preserving tasks and employee records' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async deleteDepartment(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.deleteDepartment(userId, departmentId);
  }

  @Get('departments/:departmentId/members')
  @ApiOperation({ summary: 'List department members and individual active workload' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async listMembers(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.listMembers(userId, departmentId);
  }

  @Post('departments/:departmentId/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add an employee to department' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async addMember(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
    @Body() dto: AddDepartmentMemberDto,
  ) {
    return this.departmentsService.addMember(userId, departmentId, dto);
  }

  @Delete('departments/:departmentId/members/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove an employee from department' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  @ApiParam({ name: 'userId', description: 'Employee User UUID to remove' })
  async removeMember(
    @CurrentUser('id') currentUserId: string,
    @Param('departmentId') departmentId: string,
    @Param('userId') targetUserId: string,
  ) {
    return this.departmentsService.removeMember(currentUserId, departmentId, targetUserId);
  }

  @Patch('departments/:departmentId/members/:userId/role')
  @ApiOperation({ summary: 'Update department member role (HEAD, MANAGER, MEMBER)' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  @ApiParam({ name: 'userId', description: 'Employee User UUID' })
  async updateMemberRole(
    @CurrentUser('id') currentUserId: string,
    @Param('departmentId') departmentId: string,
    @Param('userId') targetUserId: string,
    @Body() dto: UpdateDepartmentMemberRoleDto,
  ) {
    return this.departmentsService.updateMemberRole(currentUserId, departmentId, targetUserId, dto);
  }

  @Post('departments/:departmentId/manager')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign or change department head / manager' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async assignManager(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
    @Body() dto: AssignDepartmentManagerDto,
  ) {
    return this.departmentsService.assignManager(userId, departmentId, dto);
  }

  @Get('departments/:departmentId/tasks')
  @ApiOperation({ summary: 'List tasks assigned to department' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async getDepartmentTasks(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.getDepartmentTasks(userId, departmentId);
  }

  @Get('departments/:departmentId/reports')
  @ApiOperation({ summary: 'Get department completion metrics and member workload distribution' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async getDepartmentReports(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.getDepartmentReports(userId, departmentId);
  }

  @Get('departments/:departmentId/activity')
  @ApiOperation({ summary: 'Get department mutation activity timeline' })
  @ApiParam({ name: 'departmentId', description: 'Department UUID' })
  async getDepartmentActivity(
    @CurrentUser('id') userId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.departmentsService.getDepartmentActivity(userId, departmentId);
  }
}
