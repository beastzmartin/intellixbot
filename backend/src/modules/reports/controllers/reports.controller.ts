import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  Res,
  HttpStatus,
  Header,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { PERMISSION_KEYS } from '../../rbac/constants/permissions.constant';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { ReportsService } from '../services/reports.service';
import {
  CreateReportDefinitionDto,
  UpdateReportDefinitionDto,
  RunReportDto,
  RunAdhocReportDto,
  ExportReportDto,
  ReportFilterQueryDto,
  DuplicateReportDto,
  ShareReportDto,
  CreateReportScheduleDto,
  UpdateReportScheduleDto,
} from '../dto/report.dto';

@ApiTags('Reports & Analytics Engine')
@ApiBearerAuth('JWT-Auth')
@Controller('workspaces/:workspaceId/reports')
@UseGuards(JwtAuthGuard, PermissionGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) { }

  // ============================================================
  // DIRECT LIVE ANALYTICS ENDPOINTS (ORDERED BEFORE :reportId)
  // ============================================================

  @Get('overview')
  @ApiOperation({ summary: 'Workspace executive overview analytics with period comparison & charts' })
  async getOverview(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getOverviewAnalytics(workspaceId, userId, query);
  }

  @Get('metadata')
  @ApiOperation({ summary: 'Reference filter lists (employees, departments, projects, statuses, tags, custom fields)' })
  async getMetadata(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.getFilterMetadata(workspaceId, userId);
  }

  @Get('tasks')
  @ApiOperation({ summary: 'Task metrics, SLA completion rates, grouping & metric click drilldowns' })
  async getTaskReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getTaskAnalytics(workspaceId, userId, query);
  }

  @Get('employees')
  @ApiOperation({ summary: 'Transparent employee performance & configurable workload tiers' })
  async getEmployeeReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getEmployeePerformance(workspaceId, userId, query);
  }

  @Get('departments')
  @ApiOperation({ summary: 'Department performance, task allocation & contributor analytics' })
  async getDepartmentReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getDepartmentPerformance(workspaceId, userId, query);
  }

  @Get('projects')
  @ApiOperation({ summary: 'Project delivery, milestone progress, est vs actual hours & client sign-off' })
  async getProjectReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getProjectAnalytics(workspaceId, userId, query);
  }

  @Get('time-logs')
  @ApiOperation({ summary: 'Task time log analytics (separate from HR Attendance hours)' })
  async getTimeLogReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getTimeLogAnalytics(workspaceId, userId, query);
  }

  @Get('approvals')
  @ApiOperation({ summary: 'Approval workflow turnaround times & decision analytics' })
  async getApprovalReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query() query: ReportFilterQueryDto,
  ) {
    return this.reportsService.getApprovalAnalytics(workspaceId, userId, query);
  }

  @Get('standard')
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'List built-in standard report templates' })
  async getStandardReports(@Param('workspaceId') workspaceId: string) {
    return this.reportsService.getStandardReports(workspaceId);
  }

  @Post('run-adhoc')
  @ApiOperation({ summary: 'Run ad-hoc custom report configuration from Report Builder' })
  async runAdhocReport(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: RunAdhocReportDto,
  ) {
    return this.reportsService.runAdhocReport(workspaceId, userId, dto);
  }

  @Post('export-adhoc')
  @ApiOperation({ summary: 'Export ad-hoc report in CSV, XLSX, or PDF format' })
  async exportAdhocReport(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Body() exportDto: ExportReportDto,
  ) {
    return this.reportsService.exportReport(workspaceId, 'adhoc', userId, exportDto);
  }

  @Get('shared/:shareToken')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({ summary: 'Open and execute a shared workspace report link (permission verified)' })
  async getSharedReport(
    @Param('workspaceId') workspaceId: string,
    @Param('shareToken') shareToken: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.getSharedReportByToken(workspaceId, shareToken, userId);
  }

  // ============================================================
  // SCHEDULED REPORTS ENDPOINTS
  // ============================================================

  @Get('schedules')
  @ApiOperation({ summary: 'List scheduled report deliveries in workspace' })
  async listSchedules(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query('reportId') reportId?: string,
  ) {
    return this.reportsService.listSchedules(workspaceId, userId, reportId);
  }

  @Get('schedules/:scheduleId/deliveries')
  @ApiOperation({ summary: 'Inspect delivery audit logs for a scheduled report' })
  async listScheduleDeliveries(
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId') scheduleId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.listScheduleDeliveries(workspaceId, scheduleId, userId);
  }

  @Post('schedules/:scheduleId/run')
  @ApiOperation({ summary: 'Execute and deliver a scheduled report immediately' })
  async runScheduleNow(
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId') scheduleId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.runScheduleNow(workspaceId, scheduleId, userId);
  }

  @Patch('schedules/:scheduleId')
  @ApiOperation({ summary: 'Update scheduled report configuration or active toggle' })
  async updateSchedule(
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId') scheduleId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateReportScheduleDto,
  ) {
    return this.reportsService.updateSchedule(workspaceId, scheduleId, userId, dto);
  }

  @Delete('schedules/:scheduleId')
  @ApiOperation({ summary: 'Delete scheduled report configuration' })
  async deleteSchedule(
    @Param('workspaceId') workspaceId: string,
    @Param('scheduleId') scheduleId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.deleteSchedule(workspaceId, scheduleId, userId);
  }

  // ============================================================
  // SAVED REPORT DEFINITIONS CRUD, RUN, DUPLICATE, SHARE & EXPORTS
  // ============================================================

  @Post()
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Save a custom report configuration' })
  async createReport(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateReportDefinitionDto,
  ) {
    return this.reportsService.createReport(workspaceId, userId, dto);
  }

  @Get(['', 'definitions'])
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'List saved & shared reports in workspace' })
  async listReports(
    @Param('workspaceId') workspaceId: string,
    @CurrentUser('id') userId: string,
    @Query('category') category?: string,
  ) {
    return this.reportsService.listReports(workspaceId, userId, category);
  }

  @Get(':reportId')
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'Get saved report details' })
  async getReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.getReport(workspaceId, reportId, userId);
  }

  @Patch(':reportId')
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Rename or update saved report configuration' })
  async updateReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateReportDefinitionDto,
  ) {
    return this.reportsService.updateReport(workspaceId, reportId, userId, dto);
  }

  @Post(':reportId/duplicate')
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Duplicate an existing saved report' })
  async duplicateReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: DuplicateReportDto,
  ) {
    return this.reportsService.duplicateReport(workspaceId, reportId, userId, dto);
  }

  @Post(':reportId/share')
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Configure report visibility, shared recipients, and secure share link' })
  async shareReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: ShareReportDto,
  ) {
    return this.reportsService.shareReport(workspaceId, reportId, userId, dto);
  }

  @Post(':reportId/schedules')
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Schedule daily/weekly/monthly delivery via In-App, Email, or WhatsApp' })
  async createSchedule(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() dto: CreateReportScheduleDto,
  ) {
    return this.reportsService.createSchedule(workspaceId, reportId, userId, dto);
  }

  @Delete(':reportId')
  @RequirePermissions(PERMISSION_KEYS.REPORT_MANAGE)
  @ApiOperation({ summary: 'Delete saved report' })
  async deleteReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.reportsService.deleteReport(workspaceId, reportId, userId);
  }

  @Post(':reportId/run')
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'Execute saved or built-in report' })
  async runReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() runDto: RunReportDto,
  ) {
    return this.reportsService.runReport(workspaceId, reportId, userId, runDto);
  }

  @Post(':reportId/export')
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'Export saved or standard report in CSV, XLSX, or PDF format' })
  async exportReport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @CurrentUser('id') userId: string,
    @Body() exportDto: ExportReportDto,
  ) {
    return this.reportsService.exportReport(workspaceId, reportId, userId, exportDto);
  }

  @Get(':reportId/exports/:downloadToken/download')
  @RequirePermissions(PERMISSION_KEYS.REPORT_READ)
  @ApiOperation({ summary: 'Download exported CSV, XLSX, or PDF file buffer' })
  async downloadExport(
    @Param('workspaceId') workspaceId: string,
    @Param('reportId') reportId: string,
    @Param('downloadToken') downloadToken: string,
    @CurrentUser('id') userId: string,
    @Res() res: Response,
  ) {
    const file = await this.reportsService.getExportDownload(
      downloadToken,
      workspaceId,
      userId,
      reportId,
    );
    const safeName = (file.fileName || 'report').replace(/[^A-Za-z0-9._-]/g, '_');
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(HttpStatus.OK).send(file.buffer);
  }
}
