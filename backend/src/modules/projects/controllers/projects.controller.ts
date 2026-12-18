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
  NotFoundException,
  Query,
  Res,
  Header,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam } from '@nestjs/swagger';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ProjectsService } from '../services/projects.service';
import { ProjectAccessService } from '../services/project-access.service';
import { ProjectCollaborationService } from '../services/project-collaboration.service';
import {
  CreateProjectDto,
  UpdateProjectDto,
  ProjectListQueryDto,
  AddProjectMembersDto,
  UpdateProjectMemberRoleDto,
  AssignProjectDepartmentsDto,
  UpdateProjectAccessDto,
  CreateTaskGroupDto,
  UpdateTaskGroupDto,
  ReorderTaskGroupsDto,
  DeleteTaskGroupDto,
  RequestProjectMembershipDto,
  CreateMilestoneDto,
  UpdateMilestoneDto,
  ReorderMilestonesDto,
  AssignMilestoneTasksDto,
  DuplicateProjectDto,
  SaveProjectTemplateDto,
  CreateProjectFileDto,
  UpdateProjectFileDto,
  ProjectReportQueryDto,
  UpdateMemberCustomPermissionsDto,
  ManualProgressUpdateDto,
  ProjectNotificationPreferenceDto,
  ProjectCommentDto,
  UpdateProjectCommentDto,
  MilestoneDependencyDto,
  ProjectActivityQueryDto,
} from '../dto/project.dto';

@ApiTags('Projects')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ProjectsController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly projectAccessService: ProjectAccessService,
    private readonly collaborationService: ProjectCollaborationService,
  ) {}

  @Post('workspaces/:workspaceId/projects')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a new Project in Workspace' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiResponse({ status: 201, description: 'Project successfully created.' })
  async createProject(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateProjectDto,
  ) {
    return this.projectsService.createProject(userId, workspaceId, dto);
  }

  @Get('workspaces/:workspaceId/projects')
  @ApiOperation({ summary: 'List all accessible Projects in Workspace with filters and sorting' })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  async listProjects(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: ProjectListQueryDto,
  ) {
    return this.projectsService.listProjects(userId, workspaceId, query);
  }

  @Get('workspaces/:workspaceId/projects/summary')
  @ApiOperation({ summary: 'Get workspace project summary card metrics' })
  async getWorkspaceProjectSummary(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.projectsService.getWorkspaceProjectSummary(userId, workspaceId);
  }

  @Get('workspaces/:workspaceId/project-templates')
  @ApiOperation({ summary: 'List project templates in workspace' })
  async listTemplates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.collaborationService.listTemplates(workspaceId, userId);
  }

  @Get('projects/permission-matrix')
  @ApiOperation({ summary: 'Retrieve canonical project role permission matrix' })
  getPermissionMatrix() {
    return this.projectAccessService.getPermissionMatrix();
  }

  @Get('projects/:projectId')
  @ApiOperation({ summary: 'Retrieve Project details with groups, milestones, members, and departments' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  async getProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getProject(userId, projectId);
  }

  @Patch('projects/:projectId')
  @ApiOperation({ summary: 'Update Project settings, status, dates, or visibility' })
  @ApiParam({ name: 'projectId', description: 'Project UUID' })
  async updateProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ) {
    return this.projectsService.updateProject(userId, projectId, dto);
  }

  @Patch('projects/:projectId/access')
  @ApiOperation({ summary: 'Update Project visibility and restricted access roles' })
  async updateProjectAccess(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectAccessDto,
  ) {
    return this.projectsService.updateAccess(userId, projectId, dto);
  }

  @Get('projects/:projectId/overview')
  @ApiOperation({ summary: 'Get Project Overview dashboard metrics and charts' })
  async getProjectOverview(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getProjectOverview(userId, projectId);
  }

  @Get('projects/:projectId/workload')
  @ApiOperation({ summary: 'Get Project resource workload and capacity across workspace' })
  async getProjectWorkload(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.projectsService.getProjectWorkload(userId, projectId, { departmentId });
  }

  @Get('projects/:projectId/reports')
  @ApiOperation({ summary: 'Get Project reports and optional CSV export' })
  async getProjectReports(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query() query: ProjectReportQueryDto,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result: any = await this.projectsService.getProjectReports(userId, projectId, query);
    if (query?.format === 'csv' && result?.csv && res) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.fileName || 'project-report.csv'}"`);
      return res.send(result.csv);
    }
    return result;
  }

  @Get('projects/:projectId/activity')
  @ApiOperation({ summary: 'Get Project activity and audit history' })
  async listActivity(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query() query: ProjectActivityQueryDto,
  ) {
    return this.collaborationService.listActivity(userId, projectId, query);
  }

  @Get('projects/:projectId/export')
  @ApiOperation({ summary: 'Export complete Project JSON data (tasks, milestones, comments, files, activity)' })
  async exportProjectData(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.exportProjectData(userId, projectId);
  }

  @Post('projects/:projectId/bookmark')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bookmark / favorite a Project for the current user' })
  async bookmarkProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.bookmarkProject(userId, projectId);
  }

  @Delete('projects/:projectId/bookmark')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove Project bookmark' })
  async unbookmarkProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.unbookmarkProject(userId, projectId);
  }

  @Post('projects/:projectId/progress/manual')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Manually update Project progress percentage and health status' })
  async updateManualProgress(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ManualProgressUpdateDto,
  ) {
    return this.projectsService.updateManualProgress(userId, projectId, dto);
  }

  @Get('projects/:projectId/progress/history')
  @ApiOperation({ summary: 'Get Project progress update history' })
  async getProgressHistory(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getProgressHistory(userId, projectId);
  }

  @Get('projects/:projectId/eligible-assignees')
  @ApiOperation({ summary: 'List eligible employees and departments according to Project task assignment rules' })
  async getEligibleAssignees(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getEligibleAssignees(userId, projectId);
  }

  @Get('projects/:projectId/notification-preferences')
  @ApiOperation({ summary: 'Get per-user notification preferences for this Project' })
  async getNotificationPreferences(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getNotificationPreferences(userId, projectId);
  }

  @Post('projects/:projectId/notification-preferences')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save per-user notification preferences for this Project' })
  async updateNotificationPreferences(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ProjectNotificationPreferenceDto,
  ) {
    return this.projectsService.updateNotificationPreferences(userId, projectId, dto);
  }

  @Get('projects/:projectId/impact')
  @ApiOperation({ summary: 'Get impact summary before deleting a project' })
  async getDeleteImpact(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.getDeleteImpact(userId, projectId);
  }

  @Post('projects/:projectId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a Project' })
  async archiveProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.archiveProject(userId, projectId);
  }

  @Post('projects/:projectId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an Archived Project' })
  async restoreProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.restoreProject(userId, projectId);
  }

  @Post('projects/:projectId/duplicate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Duplicate Project structure and selected components' })
  async duplicateProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: DuplicateProjectDto,
    @Query('name') queryName?: string,
  ) {
    return this.projectsService.duplicateProject(userId, projectId, {
      ...dto,
      name: dto?.name || queryName,
    });
  }

  @Post('projects/:projectId/templates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Save Project structure as reusable Template' })
  async saveAsTemplate(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: SaveProjectTemplateDto,
  ) {
    return this.collaborationService.saveAsTemplate(userId, projectId, dto);
  }

  @Delete('projects/:projectId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft delete a Project' })
  async deleteProject(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.projectsService.deleteProject(userId, projectId);
  }

  // --- Members & Departments ---

  @Get('projects/:projectId/members')
  @ApiOperation({ summary: 'List Project members with direct/inherited status and workload' })
  async listMembers(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query('search') search?: string,
    @Query('role') role?: string,
    @Query('source') source?: string,
  ) {
    return this.collaborationService.listMembers(userId, projectId, { search, role, source });
  }

  @Post('projects/:projectId/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add single or multiple Project members' })
  async addMembers(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: AddProjectMembersDto,
  ) {
    return this.collaborationService.addMembers(userId, projectId, dto);
  }

  @Post('projects/:projectId/membership-request')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request contributor membership on a public workspace project' })
  async requestMembership(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: RequestProjectMembershipDto,
  ) {
    return this.collaborationService.requestMembership(userId, projectId, dto);
  }

  @Patch('projects/:projectId/members/:userId/role')
  @ApiOperation({ summary: 'Update a Project member role' })
  async updateMemberRole(
    @CurrentUser('id') currentUserId: string,
    @Param('projectId') projectId: string,
    @Param('userId') targetUserId: string,
    @Body() dto: UpdateProjectMemberRoleDto,
  ) {
    return this.collaborationService.updateMemberRole(currentUserId, projectId, targetUserId, dto);
  }

  @Patch('projects/:projectId/members/:userId/permissions')
  @ApiOperation({ summary: 'Update configurable action-level permissions for a Project member' })
  async updateMemberPermissions(
    @CurrentUser('id') currentUserId: string,
    @Param('projectId') projectId: string,
    @Param('userId') targetUserId: string,
    @Body() dto: UpdateMemberCustomPermissionsDto,
  ) {
    return this.collaborationService.updateMemberPermissions(currentUserId, projectId, targetUserId, dto);
  }

  @Delete('projects/:projectId/members/:userId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a Project member with optional task reassignment' })
  async removeMember(
    @CurrentUser('id') currentUserId: string,
    @Param('projectId') projectId: string,
    @Param('userId') targetUserId: string,
    @Query('transferTasksToUserId') transferTasksToUserId?: string,
  ) {
    return this.collaborationService.removeMember(
      currentUserId,
      projectId,
      targetUserId,
      transferTasksToUserId,
    );
  }

  @Get('projects/:projectId/members/history')
  @ApiOperation({ summary: 'Get Project member participation history' })
  async getMemberHistory(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.collaborationService.getMemberHistory(userId, projectId);
  }

  @Get('projects/:projectId/departments')
  @ApiOperation({ summary: 'List departments assigned to a Project' })
  async listDepartments(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.collaborationService.listDepartments(userId, projectId);
  }

  @Post('projects/:projectId/departments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign one or more departments to a Project' })
  async assignDepartments(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: AssignProjectDepartmentsDto,
  ) {
    return this.collaborationService.assignDepartments(userId, projectId, dto);
  }

  @Delete('projects/:projectId/departments/:departmentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a department from a Project and recalculate inherited access' })
  async removeDepartment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('departmentId') departmentId: string,
  ) {
    return this.collaborationService.removeDepartment(userId, projectId, departmentId);
  }

  // --- Task Groups / Sections ---

  @Get('projects/:projectId/task-groups')
  @ApiOperation({ summary: 'List customizable Task Groups/Sections in a Project' })
  async listTaskGroups(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.collaborationService.listTaskGroups(
      userId,
      projectId,
      includeArchived === 'true',
    );
  }

  @Post('projects/:projectId/task-groups')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a Task Group/Section in a Project' })
  async createTaskGroup(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateTaskGroupDto,
  ) {
    return this.collaborationService.createTaskGroup(userId, projectId, dto);
  }

  @Post('projects/:projectId/task-groups/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder Task Groups/Sections' })
  async reorderTaskGroups(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ReorderTaskGroupsDto,
  ) {
    return this.collaborationService.reorderTaskGroups(userId, projectId, dto);
  }

  @Patch('projects/:projectId/task-groups/:groupId')
  @ApiOperation({ summary: 'Update a Task Group/Section' })
  async updateTaskGroup(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('groupId') groupId: string,
    @Body() dto: UpdateTaskGroupDto,
  ) {
    return this.collaborationService.updateTaskGroup(userId, projectId, groupId, dto);
  }

  @Delete('projects/:projectId/task-groups/:groupId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Safely delete a Task Group without deleting tasks' })
  async deleteTaskGroup(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('groupId') groupId: string,
    @Query('moveTasksToGroupId') moveTasksToGroupId?: string,
  ) {
    return this.collaborationService.deleteTaskGroup(userId, projectId, groupId, {
      moveTasksToGroupId: moveTasksToGroupId || null,
    });
  }

  // --- Milestones ---

  @Get('projects/:projectId/milestones')
  @ApiOperation({ summary: 'List Project milestones with task progress' })
  async listMilestones(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.collaborationService.listMilestones(userId, projectId);
  }

  @Post('projects/:projectId/milestones')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a Project milestone' })
  async createMilestone(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.collaborationService.createMilestone(userId, projectId, dto);
  }

  @Post('projects/:projectId/milestones/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reorder Project milestones' })
  async reorderMilestones(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ReorderMilestonesDto,
  ) {
    return this.collaborationService.reorderMilestones(userId, projectId, dto);
  }

  @Patch('projects/:projectId/milestones/:milestoneId')
  @ApiOperation({ summary: 'Update or complete a Project milestone' })
  async updateMilestone(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.collaborationService.updateMilestone(userId, projectId, milestoneId, dto);
  }

  @Post('projects/:projectId/milestones/:milestoneId/tasks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign tasks to a milestone' })
  async assignTasksToMilestone(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: AssignMilestoneTasksDto,
  ) {
    return this.collaborationService.assignTasksToMilestone(userId, projectId, milestoneId, dto);
  }

  @Delete('projects/:projectId/milestones/:milestoneId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a Project milestone preserving tasks' })
  async deleteMilestone(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('milestoneId') milestoneId: string,
  ) {
    return this.collaborationService.deleteMilestone(userId, projectId, milestoneId);
  }

  // --- Files & Attachments ---

  @Get('projects/:projectId/files')
  @ApiOperation({ summary: 'List all Project files and connected Task attachments' })
  async listFiles(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query('search') search?: string,
    @Query('mimePrefix') mimePrefix?: string,
    @Query('uploadedBy') uploadedBy?: string,
  ) {
    return this.collaborationService.listFiles(userId, projectId, {
      search,
      mimePrefix,
      uploadedBy,
    });
  }

  @Post('projects/:projectId/files')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upload a file attachment to a Project' })
  async uploadFile(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: CreateProjectFileDto,
  ) {
    return this.collaborationService.uploadFile(userId, projectId, dto);
  }

  @Get('projects/:projectId/files/:fileId/download')
  @ApiOperation({ summary: 'Authorized download of a Project file attachment' })
  async downloadFile(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('fileId') fileId: string,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    const { file, buffer } = await this.collaborationService.downloadFile(userId, projectId, fileId);
    if (!buffer) {
      throw new NotFoundException({ code: 'FILE_BINARY_MISSING', message: 'File bytes were not found on storage.' });
    }
    applySafeDownloadHeaders(res, {
      mimeType: file.mimeType,
      fileName: file.originalFileName,
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Delete('projects/:projectId/files/:fileId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a Project file attachment' })
  async deleteFile(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.collaborationService.deleteFile(userId, projectId, fileId);
  }

  @Patch('projects/:projectId/files/:fileId')
  @ApiOperation({ summary: 'Update file category, description, visibility, or client sharing' })
  async updateFileMetadata(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('fileId') fileId: string,
    @Body() dto: UpdateProjectFileDto,
  ) {
    return this.collaborationService.updateFileMetadata(userId, projectId, fileId, dto);
  }

  @Post('projects/:projectId/files/:fileId/versions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Upload a new file version preserving version history' })
  async uploadFileVersion(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('fileId') fileId: string,
    @Body() dto: CreateProjectFileDto,
  ) {
    return this.collaborationService.uploadFileVersion(userId, projectId, fileId, dto);
  }

  // --- Milestone Dependencies ---

  @Post('projects/:projectId/milestones/:milestoneId/dependencies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add a dependency between milestones' })
  async addMilestoneDependency(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: MilestoneDependencyDto,
  ) {
    return this.collaborationService.addMilestoneDependency(userId, projectId, milestoneId, dto);
  }

  @Delete('projects/:projectId/milestones/:milestoneId/dependencies/:dependsOnMilestoneId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove a milestone dependency' })
  async removeMilestoneDependency(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('milestoneId') milestoneId: string,
    @Param('dependsOnMilestoneId') dependsOnMilestoneId: string,
  ) {
    return this.collaborationService.removeMilestoneDependency(
      userId,
      projectId,
      milestoneId,
      dependsOnMilestoneId,
    );
  }

  // --- Project Comments & Discussions ---

  @Get('projects/:projectId/comments')
  @ApiOperation({ summary: 'List Project discussions (with search, replies, reactions, unread tracking)' })
  async listProjectComments(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Query('search') search?: string,
    @Query('visibility') visibility?: string,
  ) {
    return this.collaborationService.listProjectComments(userId, projectId, { search, visibility });
  }

  @Post('projects/:projectId/comments')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a Project discussion comment or reply' })
  async createProjectComment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Body() dto: ProjectCommentDto,
  ) {
    return this.collaborationService.createProjectComment(userId, projectId, dto);
  }

  @Patch('projects/:projectId/comments/:commentId')
  @ApiOperation({ summary: 'Edit a Project comment or visibility' })
  async updateProjectComment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('commentId') commentId: string,
    @Body() dto: UpdateProjectCommentDto,
  ) {
    return this.collaborationService.updateProjectComment(userId, projectId, commentId, dto);
  }

  @Delete('projects/:projectId/comments/:commentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a Project comment' })
  async deleteProjectComment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('commentId') commentId: string,
  ) {
    return this.collaborationService.deleteProjectComment(userId, projectId, commentId);
  }

  @Post('projects/:projectId/comments/:commentId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle reaction emoji on a Project comment' })
  async toggleProjectCommentReaction(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('commentId') commentId: string,
    @Body('emoji') emoji: string,
  ) {
    return this.collaborationService.toggleProjectCommentReaction(userId, projectId, commentId, emoji);
  }

  @Post('projects/:projectId/comments/:commentId/pin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle pin state on a Project comment' })
  async togglePinProjectComment(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
    @Param('commentId') commentId: string,
  ) {
    return this.collaborationService.togglePinProjectComment(userId, projectId, commentId);
  }

  @Post('projects/:projectId/comments/mark-read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark Project comments as read for current user' })
  async markProjectCommentsRead(
    @CurrentUser('id') userId: string,
    @Param('projectId') projectId: string,
  ) {
    return this.collaborationService.markProjectCommentsRead(userId, projectId);
  }
}
