import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import {
  AcknowledgeDocumentDto,
  ArchiveEmployeeDto,
  BulkEmployeeActionDto,
  BulkImportEmployeesDto,
  CreateEmployeeDocumentDto,
  CreateHrmsEmployeeDto,
  GenerateDocumentFromTemplateDto,
  LinkEmployeeMemberDto,
  TransferOrPromoteEmployeeDto,
  UpdateHrmsEmployeeDto,
  UpdateHrmsSettingsDto,
  UpsertBranchDto,
  UpsertDesignationDto,
  UpsertDocumentTemplateDto,
  UpsertEmployeeCategoryDto,
  UpsertHrmsCustomFieldDto,
  UpsertHrmsTeamDto,
  UpsertJobGradeDto,
  UpsertLegalEntityDto,
} from '../dto/hrms.dto';
import { HrmsAccessService } from '../services/hrms-access.service';
import { HrmsAttendancePeriodService } from '../services/hrms-attendance-period.service';
import { HrmsAuditService } from '../services/hrms-audit.service';
import { HrmsDocumentsService } from '../services/hrms-documents.service';
import { HrmsEmployeesService } from '../services/hrms-employees.service';
import { HrmsLeaveService } from '../services/hrms-leave.service';
import { HrmsOrgService } from '../services/hrms-org.service';
import { HrmsPoliciesService } from '../services/hrms-policies.service';
import { HrmsSchedulingService } from '../services/hrms-scheduling.service';
import { HrmsSettingsService } from '../services/hrms-settings.service';
import { HrmsShiftsHolidaysService } from '../services/hrms-shifts-holidays.service';
import { HrmsWorkforceIntegrationService } from '../services/hrms-workforce-integration.service';
import {
  AdjustCompOffLedgerDto,
  ConsistencyRepairDto,
  ResolveLeaveConflictDto,
  SweepCompOffExpiryDto,
} from '../dto/hrms-part10.dto';
import {
  AcknowledgeRosterDto,
  AssignOpenShiftDto,
  BulkAssignRosterDto,
  ClaimOpenShiftDto,
  CopyRosterPeriodDto,
  CreateOpenShiftDto,
  DuplicateShiftDto,
  GenerateRotationScheduleDto,
  PeerRespondSwapDto,
  PublishRosterDto,
  SaveRosterDraftBatchDto,
  UpdateSchedulingConfigDto,
  UpdateShiftStatusDto,
  UpsertEmployeeAvailabilityDto,
  UpsertRotationPatternDto,
  UpsertStaffingRequirementDto,
} from '../dto/hrms-scheduling.dto';
import {
  AcknowledgeWorkforcePolicyDto,
  AdjustLeaveBalanceDto,
  ApplyHrmsLeaveDto,
  AttendancePeriodActionDto,
  BulkImportHrmsAttendanceDto,
  CreateBlackoutDateDto,
  CreateShiftAssignmentDto,
  CreateWorkforceRequestDto,
  DecideAttendancePeriodDto,
  DecideHrmsLeaveDto,
  EncashLeaveDto,
  ExtendHrmsLeaveDto,
  GrantHolidayCompOffDto,
  PrepareAttendancePeriodDto,
  ReopenAttendancePeriodDto,
  RunAccrualOrCarryForwardDto,
  UpsertHolidayCalendarDto,
  UpsertHolidayDto,
  UpsertLeavePolicyDto,
  UpsertLeaveTypeDto,
  UpsertRosterEntryDto,
  UpsertShiftDefinitionDto,
  UpsertWorkforcePolicyDto,
} from '../dto/hrms-workforce.dto';

@ApiTags('HRMS')
@Controller('workspaces/:workspaceId/hrms')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class HrmsController {
  constructor(
    private readonly access: HrmsAccessService,
    private readonly employees: HrmsEmployeesService,
    private readonly org: HrmsOrgService,
    private readonly documents: HrmsDocumentsService,
    private readonly settings: HrmsSettingsService,
    private readonly audit: HrmsAuditService,
    private readonly leave: HrmsLeaveService,
    private readonly shiftsHolidays: HrmsShiftsHolidaysService,
    private readonly scheduling: HrmsSchedulingService,
    private readonly policies: HrmsPoliciesService,
    private readonly attendancePeriods: HrmsAttendancePeriodService,
    private readonly integration: HrmsWorkforceIntegrationService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  // --- Status & Dashboard ---

  @Get('status')
  @ApiOperation({ summary: 'Get HRMS subscription, entitlement and seat status for workspace' })
  async status(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertActiveWorkspaceMembership(userId, workspaceId, {
        disallowClient: true,
        disallowGuest: true,
        anyPermissions: [
          PermissionKey.HRMS_VIEW,
          PermissionKey.HRMS_PAYSLIPS_SELF_VIEW,
          PermissionKey.HRMS_EXPENSES_APPLY,
          PermissionKey.HRMS_HELPDESK_SUBMIT,
          PermissionKey.HRMS_GRIEVANCES_SUBMIT,
          PermissionKey.BILLING_VIEW,
          PermissionKey.WORKSPACE_UPDATE,
        ],
      });
    } else {
      await this.access.assertAnyAccess(userId, workspaceId, [
        PermissionKey.HRMS_VIEW,
        PermissionKey.BILLING_VIEW,
        PermissionKey.WORKSPACE_UPDATE,
      ]);
    }
    return this.access.getSubscriptionState(workspaceId);
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Get HRMS Dashboard metrics, headcount breakdown and alerts' })
  async dashboard(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.settings.getDashboard(userId, workspaceId);
  }

  // --- Centralized Employee Management ---

  @Get('employees')
  @ApiOperation({ summary: 'List HRMS Employee Directory with search, filters, sorting and pagination' })
  async listEmployees(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('employmentType') employmentType?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
    @Query('legalEntityId') legalEntityId?: string,
    @Query('teamId') teamId?: string,
    @Query('categoryId') categoryId?: string,
    @Query('hasLoginAccount') hasLoginAccount?: string,
    @Query('tag') tag?: string,
    @Query('includeArchived') includeArchived?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortDir') sortDir?: 'asc' | 'desc',
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.employees.listDirectory(userId, workspaceId, {
      search,
      status,
      employmentType,
      departmentId,
      branchId,
      legalEntityId,
      teamId,
      categoryId,
      hasLoginAccount,
      tag,
      includeArchived,
      sortBy,
      sortDir,
      page: page ? Number(page) : undefined,
      pageSize: pageSize ? Number(pageSize) : undefined,
    });
  }

  @Get('employees/unlinked-members')
  @ApiOperation({ summary: 'List active workspace members not yet linked to an employee record' })
  async unlinkedMembers(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.employees.listUnlinkedMembers(userId, workspaceId);
  }

  @Get('employees/export')
  @ApiOperation({ summary: 'Export scoped HRMS employee directory as CSV' })
  async exportEmployees(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status: string | undefined,
    @Query('departmentId') departmentId: string | undefined,
    @Query('branchId') branchId: string | undefined,
    @Query('search') search: string | undefined,
    @Res() res: Response,
  ) {
    const { fileName, csv } = await this.employees.exportCsv(userId, workspaceId, {
      status,
      departmentId,
      branchId,
      search,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(csv);
  }

  @Post('employees/bulk-import')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk import employee records (supports dryRun validation)' })
  async bulkImport(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkImportEmployeesDto,
  ) {
    return this.employees.bulkImport(userId, workspaceId, dto);
  }

  @Post('employees/bulk-action')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk update, transfer, archive or restore selected employees' })
  async bulkAction(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkEmployeeActionDto,
  ) {
    return this.employees.bulkAction(userId, workspaceId, dto);
  }

  @Post('employees')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create HRMS employee record (with or without login account)' })
  async createEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateHrmsEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employees.createEmployee(userId, workspaceId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Get('employees/:employeeId')
  @ApiOperation({ summary: 'Get full HRMS employee profile with field-level permissions' })
  async getEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Query('revealConfidential') revealConfidential: string | undefined,
    @Req() req: Request,
  ) {
    return this.employees.getProfile(userId, workspaceId, employeeId, {
      revealConfidential: revealConfidential === 'true' || revealConfidential === '1',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Patch('employees/:employeeId')
  @ApiOperation({ summary: 'Update HRMS employee profile, personal info, bank or confidential data' })
  async updateEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: UpdateHrmsEmployeeDto,
    @Req() req: Request,
  ) {
    return this.employees.updateEmployee(userId, workspaceId, employeeId, dto, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('employees/:employeeId/link-member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Link an existing workspace member to this employee record without duplication' })
  async linkMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: LinkEmployeeMemberDto,
  ) {
    return this.employees.linkWorkspaceMember(userId, workspaceId, employeeId, dto.userId);
  }

  @Post('employees/:employeeId/unlink-member')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unlink login account from employee while preserving HR record' })
  async unlinkMember(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
  ) {
    return this.employees.unlinkWorkspaceMember(userId, workspaceId, employeeId);
  }

  @Post('employees/:employeeId/transfer-promote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record an employee transfer, promotion, or probation confirmation' })
  async transferOrPromote(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: TransferOrPromoteEmployeeDto,
  ) {
    return this.employees.transferOrPromote(userId, workspaceId, employeeId, dto);
  }

  @Post('employees/:employeeId/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive or separate an employee (resigned/terminated/suspended)' })
  async archiveEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: ArchiveEmployeeDto,
  ) {
    return this.employees.archiveEmployee(userId, workspaceId, employeeId, dto);
  }

  @Post('employees/:employeeId/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived employee back to active status' })
  async restoreEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
  ) {
    return this.employees.restoreEmployee(userId, workspaceId, employeeId);
  }

  @Get('employees/:employeeId/attendance-summary')
  @ApiOperation({ summary: 'Get Attendance, Shift & Leave Summary for an HRMS Employee' })
  async getEmployeeAttendanceSummary(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Query('days') days?: string,
  ) {
    return this.employees.getEmployeeAttendanceSummary(userId, workspaceId, employeeId, days ? Number(days) : 30);
  }

  // --- Organizational Structure & Interactive Org Chart ---

  @Get('org/structure')
  @ApiOperation({ summary: 'Get complete organizational structure catalog (departments, branches, entities, designations, grades, teams, categories, custom fields)' })
  async getStructure(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.org.getStructureOverview(userId, workspaceId);
  }

  @Get('org/chart')
  @ApiOperation({ summary: 'Get interactive Organization Chart (reporting hierarchy & department hierarchy)' })
  async getOrgChart(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.org.getOrgChart(userId, workspaceId);
  }

  @Post('org/legal-entities')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Legal Entity' })
  async createLegalEntity(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertLegalEntityDto) {
    return this.org.saveLegalEntity(userId, workspaceId, dto);
  }

  @Put('org/legal-entities/:id')
  @ApiOperation({ summary: 'Update Legal Entity' })
  async updateLegalEntity(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertLegalEntityDto) {
    return this.org.saveLegalEntity(userId, workspaceId, dto, id);
  }

  @Delete('org/legal-entities/:id')
  @ApiOperation({ summary: 'Archive Legal Entity' })
  async deleteLegalEntity(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteLegalEntity(userId, workspaceId, id);
  }

  @Post('org/branches')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Branch' })
  async createBranch(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertBranchDto) {
    return this.org.saveBranch(userId, workspaceId, dto);
  }

  @Put('org/branches/:id')
  @ApiOperation({ summary: 'Update Branch' })
  async updateBranch(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertBranchDto) {
    return this.org.saveBranch(userId, workspaceId, dto, id);
  }

  @Delete('org/branches/:id')
  @ApiOperation({ summary: 'Archive Branch' })
  async deleteBranch(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteBranch(userId, workspaceId, id);
  }

  @Post('org/job-grades')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Job Grade' })
  async createJobGrade(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertJobGradeDto) {
    return this.org.saveJobGrade(userId, workspaceId, dto);
  }

  @Put('org/job-grades/:id')
  @ApiOperation({ summary: 'Update Job Grade' })
  async updateJobGrade(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertJobGradeDto) {
    return this.org.saveJobGrade(userId, workspaceId, dto, id);
  }

  @Delete('org/job-grades/:id')
  @ApiOperation({ summary: 'Archive Job Grade' })
  async deleteJobGrade(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteJobGrade(userId, workspaceId, id);
  }

  @Post('org/designations')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Designation' })
  async createDesignation(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertDesignationDto) {
    return this.org.saveDesignation(userId, workspaceId, dto);
  }

  @Put('org/designations/:id')
  @ApiOperation({ summary: 'Update Designation' })
  async updateDesignation(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertDesignationDto) {
    return this.org.saveDesignation(userId, workspaceId, dto, id);
  }

  @Delete('org/designations/:id')
  @ApiOperation({ summary: 'Archive Designation' })
  async deleteDesignation(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteDesignation(userId, workspaceId, id);
  }

  @Post('org/teams')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create HR Team' })
  async createTeam(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertHrmsTeamDto) {
    return this.org.saveTeam(userId, workspaceId, dto);
  }

  @Put('org/teams/:id')
  @ApiOperation({ summary: 'Update HR Team' })
  async updateTeam(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertHrmsTeamDto) {
    return this.org.saveTeam(userId, workspaceId, dto, id);
  }

  @Delete('org/teams/:id')
  @ApiOperation({ summary: 'Archive HR Team' })
  async deleteTeam(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteTeam(userId, workspaceId, id);
  }

  @Post('org/categories')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Employee Category' })
  async createCategory(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertEmployeeCategoryDto) {
    return this.org.saveCategory(userId, workspaceId, dto);
  }

  @Put('org/categories/:id')
  @ApiOperation({ summary: 'Update Employee Category' })
  async updateCategory(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertEmployeeCategoryDto) {
    return this.org.saveCategory(userId, workspaceId, dto, id);
  }

  @Delete('org/categories/:id')
  @ApiOperation({ summary: 'Archive Employee Category' })
  async deleteCategory(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteCategory(userId, workspaceId, id);
  }

  @Post('custom-fields')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Custom Employee Field Definition' })
  async createCustomField(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Body() dto: UpsertHrmsCustomFieldDto) {
    return this.org.saveCustomField(userId, workspaceId, dto);
  }

  @Put('custom-fields/:id')
  @ApiOperation({ summary: 'Update Custom Employee Field Definition' })
  async updateCustomField(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string, @Body() dto: UpsertHrmsCustomFieldDto) {
    return this.org.saveCustomField(userId, workspaceId, dto, id);
  }

  @Delete('custom-fields/:id')
  @ApiOperation({ summary: 'Delete Custom Employee Field Definition' })
  async deleteCustomField(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string, @Param('id') id: string) {
    return this.org.deleteCustomField(userId, workspaceId, id);
  }

  // --- Employee Documents & Templates ---

  @Get('documents')
  @ApiOperation({ summary: 'List authorized HRMS employee documents with expiry and acknowledgment tracking' })
  async listDocuments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('pendingAcknowledgment') pendingAcknowledgment?: string,
    @Query('expiringWithinDays') expiringWithinDays?: string,
    @Query('search') search?: string,
  ) {
    return this.documents.listDocuments(userId, workspaceId, {
      employeeId,
      category,
      status,
      pendingAcknowledgment,
      expiringWithinDays: expiringWithinDays ? Number(expiringWithinDays) : undefined,
      search,
    });
  }

  @Post('employees/:employeeId/documents')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload a categorized HRMS document for an employee' })
  async uploadDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() body: any,
    @UploadedFile() file: any,
    @Headers('idempotency-key') headerIdem?: string,
  ) {
    const dto: CreateEmployeeDocumentDto = {
      title: String(body?.title || file?.originalname || 'Untitled Document'),
      category: body?.category || 'OTHER',
      description: body?.description,
      documentNumber: body?.documentNumber,
      issueDate: body?.issueDate || undefined,
      expiryDate: body?.expiryDate || undefined,
      reminderDaysBefore: body?.reminderDaysBefore ? Number(body.reminderDaysBefore) : undefined,
      visibility: body?.visibility || undefined,
      isConfidential: body?.isConfidential === true || body?.isConfidential === 'true',
      requiresAcknowledgment: body?.requiresAcknowledgment === true || body?.requiresAcknowledgment === 'true',
      templateId: body?.templateId || undefined,
      tags: Array.isArray(body?.tags) ? body.tags : typeof body?.tags === 'string' && body.tags ? body.tags.split(',').map((t: string) => t.trim()) : undefined,
      changeNote: body?.changeNote,
      idempotencyKey: body?.idempotencyKey || headerIdem,
    };
    return this.documents.uploadDocument(userId, workspaceId, employeeId, dto, file);
  }

  @Post('documents/:documentId/versions')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload a new version of an existing employee document' })
  async uploadDocumentVersion(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body('changeNote') changeNote: string | undefined,
    @Body('expiryDate') expiryDate: string | undefined,
    @UploadedFile() file: any,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file under form field "file".' });
    }
    return this.documents.uploadNewVersion(userId, workspaceId, documentId, file, changeNote, expiryDate);
  }

  @Get('documents/:documentId/download')
  @ApiOperation({ summary: 'Authorized audited download for an HRMS employee document' })
  async downloadDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Query('version') version: string | undefined,
    @Query('inline') inline: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const { buffer, fileName, mimeType } = await this.documents.downloadDocument(
      userId,
      workspaceId,
      documentId,
      version ? Number(version) : undefined,
      { ipAddress: req.ip, userAgent: req.headers['user-agent'] },
    );
    applySafeDownloadHeaders(res, {
      mimeType,
      fileName,
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Post('documents/:documentId/acknowledge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Acknowledge an employee document' })
  async acknowledgeDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Body() dto: AcknowledgeDocumentDto,
  ) {
    return this.documents.acknowledgeDocument(userId, workspaceId, documentId, dto);
  }

  @Delete('documents/:documentId')
  @ApiOperation({ summary: 'Archive/delete an employee document' })
  async deleteDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documents.deleteDocument(userId, workspaceId, documentId);
  }

  @Post('documents/send-expiry-reminders')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Process and dispatch expiry reminders for expiring employee documents' })
  async sendExpiryReminders(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.documents.sendExpiryReminders(userId, workspaceId);
  }

  @Get('document-templates')
  @ApiOperation({ summary: 'List HRMS document templates' })
  async listTemplates(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.documents.listTemplates(userId, workspaceId);
  }

  @Post('document-templates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create HRMS document template' })
  async createTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertDocumentTemplateDto,
  ) {
    return this.documents.saveTemplate(userId, workspaceId, dto);
  }

  @Put('document-templates/:id')
  @ApiOperation({ summary: 'Update HRMS document template' })
  async updateTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertDocumentTemplateDto,
  ) {
    return this.documents.saveTemplate(userId, workspaceId, dto, id);
  }

  @Delete('document-templates/:id')
  @ApiOperation({ summary: 'Archive HRMS document template' })
  async deleteTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.documents.deleteTemplate(userId, workspaceId, id);
  }

  @Post('employees/:employeeId/documents/generate')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Generate an employee document from an HRMS template' })
  async generateFromTemplate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: GenerateDocumentFromTemplateDto,
  ) {
    return this.documents.generateFromTemplate(userId, workspaceId, employeeId, dto);
  }

  // --- HR Settings & Sensitive Audit Trail ---

  @Get('settings')
  @ApiOperation({ summary: 'Get workspace HR settings, HR role presets and field/document permission policies' })
  async getSettings(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.settings.getSettings(userId, workspaceId);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Update workspace HR settings and field/document permission policies' })
  async updateSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateHrmsSettingsDto,
  ) {
    return this.settings.updateSettings(userId, workspaceId, dto);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'Query HRMS sensitive data access and change audit logs' })
  async getAuditLogs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('category') category?: string,
    @Query('action') action?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    await this.access.assertAccess(userId, workspaceId, PermissionKey.HRMS_AUDIT_VIEW, {
      feature: 'hrms_audit',
    });
    return this.audit.query(workspaceId, {
      employeeId,
      category,
      action,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  // --- Advanced Leave Management ---

  @Get('leave/dashboard')
  @ApiOperation({ summary: 'Get Leave Dashboard KPIs, balances, team on-leave, and upcoming holidays' })
  async getLeaveDashboard(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.leave.getLeaveDashboard(userId, workspaceId);
  }

  @Get('leave/types')
  @ApiOperation({ summary: 'List configured leave types' })
  async listLeaveTypes(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.leave.listLeaveTypes(userId, workspaceId);
  }

  @Post('leave/types')
  @ApiOperation({ summary: 'Create a custom leave type' })
  async createLeaveType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertLeaveTypeDto,
  ) {
    return this.leave.upsertLeaveType(userId, workspaceId, dto);
  }

  @Put('leave/types/:id')
  @ApiOperation({ summary: 'Update a leave type configuration' })
  async updateLeaveType(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertLeaveTypeDto,
  ) {
    return this.leave.upsertLeaveType(userId, workspaceId, dto, id);
  }

  @Get('leave/policies')
  @ApiOperation({ summary: 'List leave policies by workspace, department, branch, designation, seniority, or employee' })
  async listLeavePolicies(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.leave.listLeavePolicies(userId, workspaceId);
  }

  @Post('leave/policies')
  @ApiOperation({ summary: 'Create a leave policy' })
  async createLeavePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertLeavePolicyDto,
  ) {
    return this.leave.upsertLeavePolicy(userId, workspaceId, dto);
  }

  @Put('leave/policies/:id')
  @ApiOperation({ summary: 'Update a leave policy' })
  async updateLeavePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertLeavePolicyDto,
  ) {
    return this.leave.upsertLeavePolicy(userId, workspaceId, dto, id);
  }

  @Get('leave/blackouts')
  @ApiOperation({ summary: 'List leave blackout dates' })
  async listBlackoutDates(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.leave.listBlackoutDates(userId, workspaceId);
  }

  @Post('leave/blackouts')
  @ApiOperation({ summary: 'Create a leave blackout period' })
  async createBlackoutDate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateBlackoutDateDto,
  ) {
    return this.leave.createBlackoutDate(userId, workspaceId, dto);
  }

  @Delete('leave/blackouts/:id')
  @ApiOperation({ summary: 'Delete a blackout period' })
  async deleteBlackoutDate(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.leave.deleteBlackoutDate(userId, workspaceId, id);
  }

  @Get('leave/balances')
  @ApiOperation({ summary: 'List real-time employee leave balances' })
  async listLeaveBalances(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('year') year?: string,
  ) {
    return this.leave.listBalances(userId, workspaceId, { employeeId, year: year ? Number(year) : undefined });
  }

  @Get('leave/ledger')
  @ApiOperation({ summary: 'List auditable leave balance ledger entries' })
  async listLeaveLedger(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('leaveTypeId') leaveTypeId?: string,
    @Query('year') year?: string,
  ) {
    return this.leave.listLedger(userId, workspaceId, {
      employeeId,
      leaveTypeId,
      year: year ? Number(year) : undefined,
    });
  }

  @Post('leave/balances/adjust')
  @ApiOperation({ summary: 'Manually adjust an employee leave balance with ledger audit' })
  async adjustLeaveBalance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: AdjustLeaveBalanceDto,
  ) {
    return this.leave.adjustBalance(userId, workspaceId, dto);
  }

  @Post('leave/accruals/run')
  @ApiOperation({ summary: 'Run periodic leave accrual credits idempotently' })
  async runLeaveAccruals(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RunAccrualOrCarryForwardDto,
  ) {
    return this.leave.runAccruals(userId, workspaceId, dto);
  }

  @Post('leave/carry-forward/run')
  @ApiOperation({ summary: 'Run year-end carry-forward and expiry processing' })
  async runCarryForward(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RunAccrualOrCarryForwardDto,
  ) {
    return this.leave.runCarryForwardAndExpiry(userId, workspaceId, dto);
  }

  @Post('leave/encash')
  @ApiOperation({ summary: 'Encash eligible unused leave days' })
  async encashLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: EncashLeaveDto,
  ) {
    return this.leave.encashLeave(userId, workspaceId, dto);
  }

  @Get('leave/requests')
  @ApiOperation({ summary: 'List HRMS leave requests in scope' })
  async listHrmsLeaveRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('leaveType') leaveType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.leave.listLeaveRequests(userId, workspaceId, {
      status,
      employeeId,
      departmentId,
      leaveType,
      from,
      to,
    });
  }

  @Post('leave/requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Apply for full-day, half-day, or hourly leave routed through centralized Approval Engine' })
  async applyHrmsLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ApplyHrmsLeaveDto,
  ) {
    return this.leave.applyLeave(userId, workspaceId, dto);
  }

  @Post('leave/requests/:id/approve')
  @ApiOperation({ summary: 'Approve a leave request (reconciling centralized approval, balance ledger & attendance)' })
  async approveHrmsLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.leave.decideLeave(userId, workspaceId, id, 'APPROVE', dto?.comment);
  }

  @Post('leave/requests/:id/reject')
  @ApiOperation({ summary: 'Reject a leave request and restore held leave balance' })
  async rejectHrmsLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.leave.decideLeave(userId, workspaceId, id, 'REJECT', dto?.comment);
  }

  @Post('leave/requests/:id/cancel')
  @ApiOperation({ summary: 'Cancel a leave request and reverse hold/debit entries' })
  async cancelHrmsLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.leave.cancelLeave(userId, workspaceId, id, dto?.comment);
  }

  @Post('leave/requests/:id/extend')
  @ApiOperation({ summary: 'Extend an existing pending or approved leave request' })
  async extendHrmsLeave(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: ExtendHrmsLeaveDto,
  ) {
    return this.leave.extendLeave(userId, workspaceId, id, dto);
  }

  @Get('leave/conflicts')
  @ApiOperation({ summary: 'Detect and list leave vs attendance punch, holiday, weekly-off, and WFH/OD overlaps' })
  async listLeaveAttendanceConflicts(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('severity') severity?: string,
    @Query('conflictType') conflictType?: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.integration.listLeaveAttendanceConflicts(userId, workspaceId, {
      from,
      to,
      severity,
      conflictType,
      status,
      employeeId,
      departmentId,
    });
  }

  @Post('leave/conflicts/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve, waive, or re-reconcile a detected leave vs attendance overlap conflict' })
  async resolveLeaveAttendanceConflict(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ResolveLeaveConflictDto,
  ) {
    return this.integration.resolveLeaveAttendanceConflict(userId, workspaceId, dto);
  }

  @Get('leave/comp-off/ledger')
  @ApiOperation({ summary: 'Get Comp-Off FIFO expiry lots, upcoming expirations, and audit ledger' })
  async getCompOffLedger(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.integration.listCompOffLedgerAndSummary(userId, workspaceId, { employeeId, mineOnly });
  }

  @Post('leave/comp-off/sweep-expiry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run idempotent FIFO Comp-Off expiration sweep across expired credit lots' })
  async sweepCompOffExpiry(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: SweepCompOffExpiryDto,
  ) {
    return this.leave.sweepExpiredCompOffLots(userId, workspaceId, dto);
  }

  @Post('leave/comp-off/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authorized credit, revocation, or expiration adjustment on employee Comp-Off ledger' })
  async adjustCompOffLedger(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: AdjustCompOffLedgerDto,
  ) {
    return this.integration.adjustCompOffLedger(userId, workspaceId, dto);
  }

  @Get('leave/calendar')
  @ApiOperation({ summary: 'Get team leave availability calendar, holidays, and blackouts' })
  async getLeaveCalendar(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.leave.getTeamCalendar(userId, workspaceId, { from, to, departmentId, branchId });
  }

  @Get('leave/calendar.ics')
  @ApiOperation({ summary: 'Export approved leaves & holidays as an RFC 5545 ICS calendar feed' })
  async exportLeaveCalendarIcs(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Res() res: Response,
  ) {
    const ics = await this.leave.exportCalendarIcs(userId, workspaceId);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hrms-leave-calendar.ics"');
    return res.send(ics);
  }

  // --- Holiday Calendars, Shifts, Weekly Roster & Workforce Requests ---

  @Get('holiday-calendars')
  @ApiOperation({ summary: 'List holiday calendars by workspace, branch, location, department, or category' })
  async listHolidayCalendars(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('year') year?: string,
  ) {
    return this.shiftsHolidays.listHolidayCalendars(userId, workspaceId, year ? Number(year) : undefined);
  }

  @Post('holiday-calendars')
  @ApiOperation({ summary: 'Create a holiday calendar' })
  async createHolidayCalendar(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertHolidayCalendarDto,
  ) {
    return this.shiftsHolidays.upsertHolidayCalendar(userId, workspaceId, dto);
  }

  @Put('holiday-calendars/:id')
  @ApiOperation({ summary: 'Update a holiday calendar' })
  async updateHolidayCalendar(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertHolidayCalendarDto,
  ) {
    return this.shiftsHolidays.upsertHolidayCalendar(userId, workspaceId, dto, id);
  }

  @Post('holiday-calendars/:id/holidays')
  @ApiOperation({ summary: 'Add or update a holiday on a holiday calendar' })
  async addHoliday(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertHolidayDto,
  ) {
    return this.shiftsHolidays.addHoliday(userId, workspaceId, id, dto);
  }

  @Delete('holidays/:holidayId')
  @ApiOperation({ summary: 'Delete a holiday' })
  async deleteHoliday(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('holidayId') holidayId: string,
  ) {
    return this.shiftsHolidays.deleteHoliday(userId, workspaceId, holidayId);
  }

  @Get('shifts')
  @ApiOperation({ summary: 'List configured shift definitions (fixed, flexible, rotational, overnight, split, part-time, temporary, custom)' })
  async listShifts(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('shiftType') shiftType?: string,
    @Query('branchId') branchId?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.shiftsHolidays.listShifts(userId, workspaceId, { status, search, shiftType, branchId, departmentId });
  }

  @Post('shifts')
  @ApiOperation({ summary: 'Create a shift definition' })
  async createShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertShiftDefinitionDto,
  ) {
    return this.shiftsHolidays.upsertShift(userId, workspaceId, dto);
  }

  @Get('shifts/assignments')
  @ApiOperation({ summary: 'List shift assignments across employees, teams, departments, branches, and locations' })
  async listShiftAssignments(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.shiftsHolidays.listShiftAssignments(userId, workspaceId);
  }

  @Post('shifts/assignments')
  @ApiOperation({ summary: 'Assign a shift rule to an employee, team, department, branch, or location' })
  async assignShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateShiftAssignmentDto,
  ) {
    return this.shiftsHolidays.assignShift(userId, workspaceId, dto);
  }

  @Put('shifts/:id')
  @ApiOperation({ summary: 'Update a shift definition' })
  async updateShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertShiftDefinitionDto,
  ) {
    return this.shiftsHolidays.upsertShift(userId, workspaceId, dto, id);
  }

  @Post('shifts/:id/duplicate')
  @ApiOperation({ summary: 'Duplicate a shift definition into a new draft or active shift' })
  async duplicateShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DuplicateShiftDto,
  ) {
    return this.shiftsHolidays.duplicateShift(userId, workspaceId, id, dto);
  }

  @Patch('shifts/:id/status')
  @ApiOperation({ summary: 'Transition shift template status (DRAFT, ACTIVE, ARCHIVED)' })
  async updateShiftStatus(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpdateShiftStatusDto,
  ) {
    return this.shiftsHolidays.updateShiftStatus(userId, workspaceId, id, dto);
  }

  @Get('shifts/:id/versions')
  @ApiOperation({ summary: 'List immutable shift version history snapshots' })
  async listShiftVersions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.shiftsHolidays.listShiftVersions(userId, workspaceId, id);
  }

  @Get('roster')
  @ApiOperation({ summary: 'Get daily/weekly/monthly employee shift roster integrating rotations, holidays and approved leaves' })
  async getWeeklyRoster(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('view') view?: string,
    @Query('groupBy') groupBy?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
    @Query('teamId') teamId?: string,
    @Query('shiftId') shiftId?: string,
    @Query('search') search?: string,
    @Query('includeDrafts') includeDrafts?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.shiftsHolidays.getWeeklyRoster(userId, workspaceId, {
      from,
      to,
      view,
      groupBy,
      departmentId,
      branchId,
      teamId,
      shiftId,
      search,
      includeDrafts,
      page,
      limit,
    });
  }

  @Put('roster')
  @ApiOperation({ summary: 'Upsert a single day roster entry for an employee' })
  async upsertRosterEntry(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertRosterEntryDto,
  ) {
    return this.shiftsHolidays.upsertRosterEntry(userId, workspaceId, dto);
  }

  @Post('roster/bulk-assign')
  @ApiOperation({ summary: 'Bulk assign shift/off/work-mode across multiple employees and dates' })
  async bulkAssignRoster(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkAssignRosterDto,
  ) {
    return this.scheduling.bulkAssignRoster(userId, workspaceId, dto);
  }

  @Post('roster/copy')
  @ApiOperation({ summary: 'Copy roster schedule from one week/period into another' })
  async copyRosterPeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CopyRosterPeriodDto,
  ) {
    return this.scheduling.copyRosterPeriod(userId, workspaceId, dto);
  }

  @Post('roster/draft-batch')
  @ApiOperation({ summary: 'Save planner roster cell edits into unpublished draft state' })
  async saveDraftBatch(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SaveRosterDraftBatchDto,
  ) {
    return this.scheduling.saveDraftBatch(userId, workspaceId, dto);
  }

  @Get('roster/publish-diff')
  @ApiOperation({ summary: 'Preview unpublished roster draft diff and scheduling conflicts prior to publishing' })
  async getPublicationDiff(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.scheduling.getPublicationDiff(userId, workspaceId, { from, to, departmentId, branchId });
  }

  @Post('roster/publish')
  @ApiOperation({ summary: 'Publish drafted roster immediately or schedule future release and notify impacted employees' })
  async publishRoster(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PublishRosterDto,
  ) {
    return this.scheduling.publishRoster(userId, workspaceId, dto);
  }

  @Get('roster/publications')
  @ApiOperation({ summary: 'List roster publication history & versions' })
  async listPublications(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.scheduling.listPublications(userId, workspaceId);
  }

  @Post('roster/acknowledge')
  @ApiOperation({ summary: 'Acknowledge published roster schedule as an employee' })
  async acknowledgeRoster(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: AcknowledgeRosterDto,
  ) {
    return this.scheduling.acknowledgeRoster(userId, workspaceId, dto);
  }

  @Get('scheduling/config')
  @ApiOperation({ summary: 'Get workspace scheduling compliance and swap configuration' })
  async getSchedulingConfig(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.scheduling.getSchedulingConfig(userId, workspaceId);
  }

  @Put('scheduling/config')
  @ApiOperation({ summary: 'Update workspace scheduling compliance and swap configuration' })
  async updateSchedulingConfig(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateSchedulingConfigDto,
  ) {
    return this.scheduling.updateSchedulingConfig(userId, workspaceId, dto);
  }

  @Get('scheduling/rotations')
  @ApiOperation({ summary: 'List shift rotation patterns' })
  async listRotationPatterns(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.scheduling.listRotationPatterns(userId, workspaceId);
  }

  @Post('scheduling/rotations')
  @ApiOperation({ summary: 'Create a shift rotation pattern' })
  async createRotationPattern(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertRotationPatternDto,
  ) {
    return this.scheduling.upsertRotationPattern(userId, workspaceId, dto);
  }

  @Put('scheduling/rotations/:id')
  @ApiOperation({ summary: 'Update a shift rotation pattern' })
  async updateRotationPattern(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertRotationPatternDto,
  ) {
    return this.scheduling.upsertRotationPattern(userId, workspaceId, dto, id);
  }

  @Post('scheduling/rotations/preview')
  @ApiOperation({ summary: 'Preview deterministic rotation expansion and conflicts without writing' })
  async previewRotationSchedule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: GenerateRotationScheduleDto,
  ) {
    return this.scheduling.previewRotationSchedule(userId, workspaceId, dto);
  }

  @Post('scheduling/rotations/apply')
  @ApiOperation({ summary: 'Idempotently apply rotation pattern slots into roster while honoring locked manual overrides' })
  async applyRotationSchedule(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: GenerateRotationScheduleDto,
  ) {
    return this.scheduling.applyRotationSchedule(userId, workspaceId, dto);
  }

  @Get('scheduling/staffing-requirements')
  @ApiOperation({ summary: 'List staffing coverage minimum and target rules' })
  async listStaffingRequirements(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.scheduling.listStaffingRequirements(userId, workspaceId);
  }

  @Post('scheduling/staffing-requirements')
  @ApiOperation({ summary: 'Create a staffing coverage rule' })
  async createStaffingRequirement(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertStaffingRequirementDto,
  ) {
    return this.scheduling.upsertStaffingRequirement(userId, workspaceId, dto);
  }

  @Put('scheduling/staffing-requirements/:id')
  @ApiOperation({ summary: 'Update a staffing coverage rule' })
  async updateStaffingRequirement(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: UpsertStaffingRequirementDto,
  ) {
    return this.scheduling.upsertStaffingRequirement(userId, workspaceId, dto, id);
  }

  @Delete('scheduling/staffing-requirements/:id')
  @ApiOperation({ summary: 'Delete a staffing coverage rule' })
  async deleteStaffingRequirement(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.scheduling.deleteStaffingRequirement(userId, workspaceId, id);
  }

  @Get('scheduling/coverage')
  @ApiOperation({ summary: 'Get branch/department/shift staffing coverage and shortage report' })
  async getStaffingCoverage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('teamId') teamId?: string,
    @Query('shiftId') shiftId?: string,
  ) {
    return this.scheduling.getStaffingCoverage(userId, workspaceId, { from, to, branchId, departmentId, teamId, shiftId });
  }

  @Get('scheduling/suggest-candidates')
  @ApiOperation({ summary: 'Suggest ranked eligible candidates deterministically for an open or understaffed slot' })
  async suggestCandidates(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('date') date: string,
    @Query('shiftId') shiftId: string,
    @Query('branchId') branchId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('teamId') teamId?: string,
    @Query('designationId') designationId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.scheduling.suggestCandidatesForSlot(userId, workspaceId, {
      date,
      shiftId,
      branchId,
      departmentId,
      teamId,
      designationId,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('scheduling/open-shifts')
  @ApiOperation({ summary: 'List open and emergency shift slots' })
  async listOpenShifts(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.scheduling.listOpenShifts(userId, workspaceId, { from, to, status, departmentId, branchId });
  }

  @Post('scheduling/open-shifts')
  @ApiOperation({ summary: 'Post an open or emergency shift slot' })
  async createOpenShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateOpenShiftDto,
  ) {
    return this.scheduling.createOpenShift(userId, workspaceId, dto);
  }

  @Post('scheduling/open-shifts/:id/claim')
  @ApiOperation({ summary: 'Claim or volunteer for an open shift (concurrency-safe atomic claim or approval request)' })
  async claimOpenShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: ClaimOpenShiftDto,
  ) {
    return this.scheduling.claimOpenShift(userId, workspaceId, id, dto);
  }

  @Post('scheduling/open-shifts/:id/assign')
  @ApiOperation({ summary: 'Directly assign an employee to fill an open shift slot' })
  async assignOpenShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: AssignOpenShiftDto,
  ) {
    return this.scheduling.assignOpenShift(userId, workspaceId, id, dto);
  }

  @Post('scheduling/open-shifts/:id/cancel')
  @ApiOperation({ summary: 'Cancel an open shift slot' })
  async cancelOpenShift(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.scheduling.cancelOpenShift(userId, workspaceId, id);
  }

  @Get('scheduling/availability/me')
  @ApiOperation({ summary: 'Get employee own availability & shift preferences' })
  async getMyAvailability(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.scheduling.getAvailability(userId, workspaceId, employeeId);
  }

  @Put('scheduling/availability/me')
  @ApiOperation({ summary: 'Update employee availability & shift preferences' })
  async upsertMyAvailability(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertEmployeeAvailabilityDto,
  ) {
    return this.scheduling.upsertAvailability(userId, workspaceId, dto);
  }

  @Get('scheduling/availability/team')
  @ApiOperation({ summary: 'List team availability & preferences within caller RBAC scope' })
  async listTeamAvailability(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.scheduling.listTeamAvailability(userId, workspaceId, { departmentId, branchId });
  }

  @Get('scheduling/conflicts')
  @ApiOperation({ summary: 'Scan roster window for overlaps, rest-gap, leave, holiday and policy conflicts' })
  async getConflictCenter(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.scheduling.getConflictCenter(userId, workspaceId, { from, to, departmentId, branchId });
  }

  @Get('scheduling/analytics')
  @ApiOperation({ summary: 'Get workforce scheduling adherence, coverage, workload & conflict analytics' })
  async getSchedulingAnalytics(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.scheduling.getSchedulingAnalytics(userId, workspaceId, { from, to, departmentId, branchId });
  }

  @Get('workforce-requests')
  @ApiOperation({ summary: 'List shift exchange, overtime, WFH/remote, regularization, and policy exception requests' })
  async listWorkforceRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('requestType') requestType?: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.shiftsHolidays.listWorkforceRequests(userId, workspaceId, { requestType, status, employeeId });
  }

  @Post('workforce-requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit a shift exchange, overtime/comp-off, WFH/remote, regularization, or policy exception request' })
  async createWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateWorkforceRequestDto,
  ) {
    return this.shiftsHolidays.createWorkforceRequest(userId, workspaceId, dto);
  }

  @Post('workforce-requests/:id/approve')
  @ApiOperation({ summary: 'Approve a workforce request and apply roster, overtime/comp-off, WFH, or regularization changes' })
  async approveWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.shiftsHolidays.decideWorkforceRequest(userId, workspaceId, id, 'APPROVE', dto?.comment);
  }

  @Post('workforce-requests/:id/reject')
  @ApiOperation({ summary: 'Reject a workforce request' })
  async rejectWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.shiftsHolidays.decideWorkforceRequest(userId, workspaceId, id, 'REJECT', dto?.comment);
  }

  @Post('workforce-requests/:id/peer-respond')
  @ApiOperation({ summary: 'Peer accept or decline a shift swap / replacement request before manager approval' })
  async peerRespondWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: PeerRespondSwapDto,
  ) {
    return this.shiftsHolidays.peerRespondWorkforceRequest(userId, workspaceId, id, dto.decision === 'ACCEPT', dto.comment);
  }

  @Post('workforce-requests/:id/withdraw')
  @ApiOperation({ summary: 'Withdraw a pending workforce request submitted by the caller' })
  async withdrawWorkforceRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: DecideHrmsLeaveDto,
  ) {
    return this.shiftsHolidays.withdrawWorkforceRequest(userId, workspaceId, id, dto?.comment);
  }

  @Get('attendance/overview')
  @ApiOperation({ summary: 'Get attendance records and Attendance module subscription sync status' })
  async getAttendanceOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.shiftsHolidays.getAttendanceOverview(userId, workspaceId, { from, to, employeeId });
  }

  @Post('attendance/reconcile')
  @ApiOperation({ summary: 'Reconcile attendance logs against shifts, approved leaves, holidays, and weekly offs' })
  async reconcileAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.shiftsHolidays.reconcileAttendance(userId, workspaceId, { from, to });
  }

  @Post('attendance/import')
  @ApiOperation({ summary: 'Import manual attendance records (allowed when Attendance module is not subscribed)' })
  async importManualAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkImportHrmsAttendanceDto,
  ) {
    return this.shiftsHolidays.importManualAttendance(userId, workspaceId, dto);
  }

  @Post('employees/sync-workspace')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently sync active workspace members to HRMS employees and backfill Attendance 2.0 records' })
  async syncWorkspaceEmployees(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('lookbackDays') lookbackDays?: string,
  ) {
    return this.employees.syncWorkspaceMembershipsAndAttendance(
      userId,
      workspaceId,
      lookbackDays ? Number(lookbackDays) : 30,
    );
  }

  @Get('attendance-periods')
  @ApiOperation({ summary: 'List monthly HRMS attendance closing periods and lock snapshots' })
  async listAttendancePeriods(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.attendancePeriods.listPeriods(userId, workspaceId);
  }

  @Get('attendance-periods/:periodKey')
  @ApiOperation({ summary: 'Get monthly attendance closing period details, blockers, and snapshot rows' })
  async getAttendancePeriodDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
  ) {
    return this.attendancePeriods.getPeriodDetail(userId, workspaceId, periodKey);
  }

  @Post('attendance-periods/prepare')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Prepare or review monthly attendance summary and reconcile blockers prior to approval' })
  async prepareAttendancePeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: PrepareAttendancePeriodDto,
  ) {
    return this.attendancePeriods.prepareOrReviewPeriod(userId, workspaceId, dto.periodKey, dto.notes, {
      employeeIds: dto.employeeIds,
      departmentId: dto.departmentId,
      branchId: dto.branchId,
      teamId: dto.teamId,
    });
  }

  @Get('attendance-periods/:periodKey/verify-snapshots')
  @ApiOperation({ summary: 'Verify per-row and period SHA-256 snapshot integrity, lock immutability, and version diffs' })
  async verifyAttendancePeriodSnapshots(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
    @Query('version') version?: string,
  ) {
    return this.attendancePeriods.verifyPeriodSnapshotIntegrity(
      userId,
      workspaceId,
      periodKey,
      version ? Number(version) : undefined,
    );
  }

  @Get('integration/consistency')
  @ApiOperation({ summary: 'Run read-only HRMS, Leave, Attendance, and Payroll cross-module consistency scan' })
  async getConsistencyDiagnostics(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.integration.getConsistencyDiagnostics(userId, workspaceId, { from, to });
  }

  @Post('integration/consistency/repair')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run consistency repair (supports dryRun=true preview; never mutates locked periods)' })
  async repairConsistency(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ConsistencyRepairDto,
  ) {
    return this.integration.runConsistencyRepair(userId, workspaceId, dto);
  }

  @Get('analytics/attendance-utilization')
  @ApiOperation({ summary: 'Get advisory Attendance vs Task Time Tracking utilization insights (payrollImpact=NONE)' })
  async getAttendanceVsTaskUtilization(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('departmentId') departmentId?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.integration.getAttendanceVsTaskUtilization(userId, workspaceId, {
      from,
      to,
      departmentId,
      branchId,
    });
  }

  @Post('attendance-periods/:periodKey/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit monthly attendance closing for approval workflow (blocks if unresolved discrepancies remain)' })
  async submitAttendancePeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
    @Body() dto?: AttendancePeriodActionDto,
  ) {
    return this.attendancePeriods.submitPeriodForApproval(userId, workspaceId, periodKey, dto?.comment);
  }

  @Post('attendance-periods/:periodKey/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a submitted monthly attendance closing period' })
  async decideAttendancePeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
    @Body() dto: DecideAttendancePeriodDto,
  ) {
    return this.attendancePeriods.decidePeriodApproval(userId, workspaceId, periodKey, dto.decision, dto.comment);
  }

  @Post('attendance-periods/:periodKey/lock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lock an approved monthly attendance period and freeze immutable payroll-ready employee snapshots' })
  async lockAttendancePeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
  ) {
    return this.attendancePeriods.lockPeriod(userId, workspaceId, periodKey);
  }

  @Post('attendance-periods/:periodKey/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Controlled reopen of a locked monthly attendance period with mandatory reason and version bump' })
  async reopenAttendancePeriod(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('periodKey') periodKey: string,
    @Body() dto: ReopenAttendancePeriodDto,
  ) {
    return this.attendancePeriods.reopenPeriod(userId, workspaceId, periodKey, dto.reason);
  }

  @Post('attendance/:recordId/comp-off')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Idempotently credit compensatory leave for working on a holiday or weekly off' })
  async grantHolidayCompOff(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordId') recordId: string,
    @Body() body?: GrantHolidayCompOffDto,
  ) {
    return this.shiftsHolidays.grantHolidayCompOff(userId, workspaceId, recordId, body?.days);
  }

  @Get('tasks/availability')
  @ApiOperation({ summary: 'Get approved employee leave windows for task assignment and scheduling workflows' })
  async getTaskSchedulingAvailability(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userIds') userIds?: string,
    @Query('employeeIds') employeeIds?: string,
  ) {
    return this.shiftsHolidays.getTaskSchedulingAvailability(userId, workspaceId, {
      from,
      to,
      userIds: userIds ? userIds.split(',').filter(Boolean) : undefined,
      employeeIds: employeeIds ? employeeIds.split(',').filter(Boolean) : undefined,
    });
  }

  // --- Versioned Workforce Policies ---

  @Get('policies')
  @ApiOperation({ summary: 'List versioned workforce policies and employee acknowledgment status' })
  async listWorkforcePolicies(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('category') category?: string,
    @Query('scopeType') scopeType?: string,
    @Query('includeSuperseded') includeSuperseded?: string,
  ) {
    return this.policies.listPolicies(userId, workspaceId, { category, scopeType, includeSuperseded });
  }

  @Get('policies/:id')
  @ApiOperation({ summary: 'Read the complete text of one policy version' })
  async getWorkforcePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
  ) {
    return this.policies.getPolicy(userId, workspaceId, id);
  }

  @Get('policies/:groupId/revisions')
  @ApiOperation({ summary: 'List revision history for a workforce policy group' })
  async getWorkforcePolicyRevisions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('groupId') groupId: string,
  ) {
    return this.policies.getPolicyRevisions(userId, workspaceId, groupId);
  }

  @Post('policies')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or publish a new version of a workforce policy' })
  async upsertWorkforcePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpsertWorkforcePolicyDto,
  ) {
    return this.policies.upsertPolicy(userId, workspaceId, dto);
  }

  @Post('policies/:id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge a workforce policy version as the signed-in employee' })
  async acknowledgeWorkforcePolicy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('id') id: string,
    @Body() dto: AcknowledgeWorkforcePolicyDto,
  ) {
    return this.policies.acknowledgePolicy(userId, workspaceId, id, dto);
  }
}
