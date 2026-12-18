import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Optional,
  Post,
  Put,
  Patch,
  Param,
  Body,
  Headers,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  SAFE_INLINE_IMAGE_MIMES,
  applySafeDownloadHeaders,
  buildSafeContentDisposition,
  isBlockedFilename,
  isDangerousMimeType,
  normalizeMimeType,
} from '../../integrations/file-security.util';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { DecimalNumberInterceptor } from '../../../common/interceptors/decimal-number.interceptor';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { EmployeesService } from '../services/employees.service';
import { AttendanceAutomationService } from '../services/attendance-automation.service';
import { AttendanceChannelsService } from '../services/attendance-channels.service';
import { AttendanceReconciliationService } from '../services/attendance-reconciliation.service';
import { AttendanceService } from '../services/attendance.service';
import { AttendanceCommandCenterService } from '../services/attendance-command-center.service';
import { AttendanceCommandCenterQueryDto } from '../dto/attendance-command-center.dto';
import { AttendanceCalendarService } from '../services/attendance-calendar.service';
import {
  AttendanceCalendarQueryDto,
  AttendanceDayDetailQueryDto,
  SaveAttendanceCalendarViewDto,
  UpdateAttendanceCalendarPreferencesDto,
} from '../dto/attendance-calendar.dto';
import { AttendanceVerificationService, RequestVerificationContext } from '../services/attendance-verification.service';
import { LeaveService } from '../services/leave.service';
import { describeAttendanceCapabilities } from '../services/attendance-capabilities.helper';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  AppealVerificationReviewDto,
  BulkAttendanceCorrectionDto,
  CheckInDto,
  CreateAttendanceCorrectionDto,
  CreateDeviceAdapterDto,
  CreateEmployeeDto,
  CreateLeaveRequestDto,
  CreateQrTerminalDto,
  DecideAttendanceCorrectionDto,
  DecideDeviceTrustDto,
  DecideVerificationReviewDto,
  EnrollEmployeeCredentialDto,
  IssueCaptureChallengeDto,
  ManualAttendanceDto,
  OfflineAttendanceSyncDto,
  RegisterTrustedDeviceDto,
  ResolveDiscrepancyDto,
  ReviewLeaveRequestDto,
  RevokeOwnDeviceDto,
  UpdateAttendanceSettingsDto,
  UpdateEmployeeDto,
  UpdateLocationConsentDto,
} from '../dto/hr.dto';

/** These two bodies have no DTO class, so the key is checked here before it reaches a unique column. */
function readIdempotencyKey(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : undefined;
}

@ApiTags('Employees, Attendance & Leave')
@Controller('workspaces/:workspaceId')
@UseGuards(JwtAuthGuard)
@UseInterceptors(DecimalNumberInterceptor)
@ApiBearerAuth('JWT-Auth')
export class HrController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly attendanceService: AttendanceService,
    private readonly leaveService: LeaveService,
    private readonly channelsService: AttendanceChannelsService,
    private readonly attendanceAutomation: AttendanceAutomationService,
    @Optional() private readonly verificationService?: AttendanceVerificationService,
    @Optional() private readonly reconciliation?: AttendanceReconciliationService,
    @Optional() private readonly commandCenter?: AttendanceCommandCenterService,
    @Optional() private readonly calendarService?: AttendanceCalendarService,
    @Optional() private readonly authz?: AuthorizationService,
  ) {}

  private extractReqContext(
    req: any,
    dto?: {
      deviceId?: string;
      platform?: string;
      appVersion?: string;
      osVersion?: string;
      attestationStatus?: string;
      attestationProvider?: string;
    },
  ): RequestVerificationContext {
    return {
      socketIp: req?.socket?.remoteAddress || req?.connection?.remoteAddress || null,
      expressReqIp: req?.ip || null,
      forwardedForHeader: req?.headers?.['x-forwarded-for'] || null,
      realIpHeader: req?.headers?.['x-real-ip'] || null,
      rawDeviceIdHeader: dto?.deviceId || (req?.headers?.['x-device-id'] as string) || null,
      deviceCookie: req?.cookies?.device_id || null,
      userAgent: (req?.headers?.['user-agent'] as string) || null,
      platform: (dto?.platform?.toUpperCase() as any) || undefined,
      appVersion: dto?.appVersion || null,
      osVersion: dto?.osVersion || null,
      attestationStatus: dto?.attestationStatus || null,
      attestationProvider: dto?.attestationProvider || null,
    };
  }

  // --- Employees ---

  @Get('employees')
  @ApiOperation({ summary: 'List Workspace Employees (Scope-Enforced)' })
  async listEmployees(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('departmentId') departmentId?: string,
    @Query('search') search?: string,
  ) {
    return this.employeesService.listEmployees(userId, workspaceId, {
      status,
      departmentId,
      search,
    });
  }

  @Post('employees')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create or Link Employee Profile in Workspace' })
  async createEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.employeesService.createOrLinkEmployee(userId, workspaceId, dto);
  }

  @Patch('employees/:employeeId')
  @ApiOperation({ summary: 'Update Employee Profile & HR Settings' })
  async updateEmployee(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employeesService.updateEmployee(userId, workspaceId, employeeId, dto);
  }

  @Get('employees/:employeeId/documents')
  @ApiOperation({ summary: 'List Workspace Employee Documents' })
  async listEmployeeDocuments(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
  ) {
    return this.employeesService.listEmployeeDocuments(userId, workspaceId, employeeId);
  }

  @Post('employees/:employeeId/documents')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 25 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload Document for Workspace Employee to Active Storage Provider' })
  async uploadEmployeeDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @UploadedFile() file: any,
    @Body('idempotencyKey') bodyIdem?: string,
    @Headers('idempotency-key') headerIdem?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a document under form field "file".' });
    }
    return this.employeesService.uploadEmployeeDocument(userId, workspaceId, employeeId, file, {
      idempotencyKey: bodyIdem || headerIdem,
    });
  }

  @Get('employees/:employeeId/documents/:documentId/download')
  @ApiOperation({ summary: 'Authorized Download for Workspace Employee Document' })
  async downloadEmployeeDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Param('documentId') documentId: string,
    @Query('inline') inline: string | undefined,
    @Res() res: Response,
  ) {
    const { asset, buffer } = await this.employeesService.downloadEmployeeDocument(
      userId,
      workspaceId,
      employeeId,
      documentId,
    );
    applySafeDownloadHeaders(res, {
      mimeType: asset.mimeType,
      fileName: asset.originalFileName || 'document',
      buffer,
      inlineRequested: inline === '1' || inline === 'true',
    });
    return res.send(buffer);
  }

  @Delete('employees/:employeeId/documents/:documentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete Workspace Employee Document' })
  async deleteEmployeeDocument(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Param('documentId') documentId: string,
  ) {
    return this.employeesService.deleteEmployeeDocument(userId, workspaceId, employeeId, documentId);
  }

  // --- Attendance ---

  @Get('attendance')
  @ApiOperation({ summary: 'List Workspace Attendance Records (Scope-Enforced)' })
  async listAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') targetUserId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
    @Query('status') status?: string,
    @Query('discrepancyStatus') discrepancyStatus?: string,
    @Query('limit') limit?: string,
  ) {
    return this.attendanceService.listAttendance(userId, workspaceId, {
      from,
      to,
      userId: targetUserId,
      employeeId,
      departmentId,
      status,
      discrepancyStatus,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('attendance/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check In for Current Shift' })
  async checkIn(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
    @Req() req?: any,
  ) {
    return this.attendanceService.checkIn(userId, workspaceId, dto, this.extractReqContext(req, dto));
  }

  @Post('attendance/check-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check Out for Current Shift' })
  async checkOut(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
    @Req() req?: any,
  ) {
    return this.attendanceService.checkOut(userId, workspaceId, dto, this.extractReqContext(req, dto));
  }

  @Post('attendance/break-start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start Break Session' })
  async startBreak(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: { notes?: string; breakCategory?: string; platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API'; deviceId?: string; idempotencyKey?: string },
    @Req() req?: any,
  ) {
    const reqCtx = this.extractReqContext(req, dto);
    const chMethod = reqCtx?.platform === 'ANDROID' || reqCtx?.platform === 'IOS' ? 'MOBILE' : 'WEB';
    return this.attendanceService.startBreak(userId, workspaceId, dto?.notes, chMethod, readIdempotencyKey(dto?.idempotencyKey), dto?.breakCategory, reqCtx);
  }

  @Post('attendance/break-end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'End Active Break Session' })
  async endBreak(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: { platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API'; deviceId?: string; idempotencyKey?: string },
    @Req() req?: any,
  ) {
    const reqCtx = this.extractReqContext(req, dto);
    const chMethod = reqCtx?.platform === 'ANDROID' || reqCtx?.platform === 'IOS' ? 'MOBILE' : 'WEB';
    return this.attendanceService.endBreak(userId, workspaceId, chMethod, readIdempotencyKey(dto?.idempotencyKey), reqCtx);
  }

  @Get('attendance/settings')
  @ApiOperation({ summary: 'Get Workspace Attendance Rules & Shift Defaults' })
  async getAttendanceSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.getAttendanceSettings(userId, workspaceId);
  }

  @Put('attendance/settings')
  @ApiOperation({ summary: 'Update Workspace Attendance Rules & Shift Defaults' })
  async updateAttendanceSettings(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateAttendanceSettingsDto,
  ) {
    return this.attendanceService.updateAttendanceSettings(userId, workspaceId, dto);
  }

  @Get('attendance/capabilities')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'What the signed-in person may do in each part of Attendance, and in which scope' })
  async getAttendanceCapabilities(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return describeAttendanceCapabilities(this.authz!, userId, workspaceId);
  }

  @Get('attendance/my/unresolved-punches')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Days on which the signed-in person still misses a check-in or check-out' })
  async getMyUnresolvedPunches(@CurrentUser('id') userId: string, @Param('workspaceId') workspaceId: string) {
    return this.attendanceService.getMyUnresolvedPunches(userId, workspaceId);
  }

  @Get('attendance/sources')
  @ApiOperation({ summary: 'Get Active Attendance Capture Sources & Sync Health' })
  async getAttendanceSources(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.getAttendanceSources(userId, workspaceId);
  }

  @Get('attendance/privacy')
  @ApiOperation({ summary: 'Get Location Privacy Policy, Consent Status & Coordinate Retention Summary' })
  async getAttendancePrivacy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.getAttendancePrivacyOverview(userId, workspaceId);
  }

  @Post('attendance/location-consent')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Grant or Withdraw Location Collection Consent for Attendance' })
  async updateAttendanceLocationConsent(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateLocationConsentDto,
  ) {
    return this.attendanceService.updateMyLocationConsent(userId, workspaceId, Boolean(dto.granted), dto.note);
  }

  @Post('attendance/purge-expired-locations')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Purge Expired Raw GPS Coordinates Beyond Retention Window' })
  async purgeExpiredAttendanceLocations(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.purgeExpiredLocationData(userId, workspaceId);
  }

  @Get('attendance/corrections')
  @ApiOperation({ summary: 'List Attendance Regularization & Correction Requests' })
  async listCorrections(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.attendanceService.listCorrections(userId, workspaceId, { status, employeeId });
  }

  @Post('attendance/corrections')
  @ApiOperation({ summary: 'Submit Attendance Correction / Regularization Request' })
  async submitCorrection(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateAttendanceCorrectionDto,
  ) {
    return this.attendanceService.submitCorrection(userId, workspaceId, dto);
  }

  @Post('attendance/corrections/:requestId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or Reject Attendance Correction Request' })
  async decideCorrection(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('requestId') requestId: string,
    @Body() dto: DecideAttendanceCorrectionDto,
  ) {
    return this.attendanceService.decideCorrection(userId, workspaceId, requestId, dto);
  }

  @Post('attendance/manual')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Create or Adjust Attendance Record (Authorized)' })
  async upsertManualAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: ManualAttendanceDto,
  ) {
    return this.attendanceService.upsertManualAttendance(userId, workspaceId, dto);
  }

  // --- Part 05 Attendance Command Center (static routes placed before :recordId wildcard) ---

  @Get('attendance/command-center/overview')
  @ApiOperation({ summary: 'Attendance Command Center: Permission-Aware Live Overview & Self-Service Bundle' })
  async getCommandCenterOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getOverview(userId, workspaceId, query);
  }

  @Get('attendance/command-center/live-board')
  @ApiOperation({ summary: 'Attendance Command Center: Live Workforce Presence & State Board' })
  async getCommandCenterLiveBoard(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getLiveWorkforceBoard(userId, workspaceId, query);
  }

  @Get('attendance/command-center/activity-feed')
  @ApiOperation({ summary: 'Attendance Command Center: Scoped Live Activity & Punch Stream' })
  async getCommandCenterActivityFeed(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getActivityFeed(userId, workspaceId, query);
  }

  @Get('attendance/command-center/org-breakdown')
  @ApiOperation({ summary: 'Attendance Command Center: Department, Branch & Team Breakdown' })
  async getCommandCenterOrgBreakdown(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getOrgBreakdown(userId, workspaceId, query);
  }

  @Get('attendance/command-center/analytics')
  @ApiOperation({ summary: 'Attendance Command Center: 14-Chart Server-Side Analytics Suite' })
  async getCommandCenterAnalytics(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getAnalytics(userId, workspaceId, query);
  }

  @Get('attendance/command-center/exceptions')
  @ApiOperation({ summary: 'Attendance Command Center: Unified Prioritized Exception & Action Inbox' })
  async getCommandCenterExceptions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getExceptionInbox(userId, workspaceId, query);
  }

  @Get('attendance/command-center/records')
  @ApiOperation({ summary: 'Attendance Command Center: Full Server-Paginated Attendance Records Table' })
  async getCommandCenterRecords(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.listRecordsPaginated(userId, workspaceId, query);
  }

  @Get('attendance/command-center/export')
  @ApiOperation({ summary: 'Attendance Command Center: Scoped Attendance Export (JSON or CSV)' })
  async exportCommandCenterRecords(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
    @Query('format') format: string = 'json',
    @Res({ passthrough: true }) res?: Response,
  ) {
    const mode = format?.toLowerCase() === 'csv' ? 'csv' : 'json';
    const result = await this.commandCenter!.exportRecords(userId, workspaceId, query, mode);
    if (mode === 'csv' && 'csv' in result && res) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return result.csv;
    }
    return result;
  }

  @Get('attendance/command-center/filters')
  @ApiOperation({ summary: 'Attendance Command Center: Scope-Filtered Global Filter Options' })
  async getCommandCenterFilterOptions(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.commandCenter!.getFilterOptions(userId, workspaceId);
  }

  @Get('attendance/command-center/employees/:employeeId')
  @ApiOperation({ summary: 'Attendance Command Center: Employee Attendance Detail Drawer Data' })
  async getCommandCenterEmployeeDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('employeeId') employeeId: string,
    @Query() query: AttendanceCommandCenterQueryDto,
  ) {
    return this.commandCenter!.getEmployeeDetail(userId, workspaceId, employeeId, query);
  }

  // --- Part 06 Attendance Calendar, Timeline & Matrix (static routes placed before :recordId wildcard) ---

  @Get('attendance/calendar/employee')
  @ApiOperation({ summary: 'Attendance Calendar: Scoped Employee Daily/Weekly/Monthly Calendar & Summary' })
  async getEmployeeAttendanceCalendar(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCalendarQueryDto,
  ) {
    return this.calendarService!.getEmployeeCalendar(userId, workspaceId, query);
  }

  @Get('attendance/calendar/heatmap')
  @ApiOperation({ summary: 'Attendance Calendar: Yearly Attendance Heatmap & Monthly Metrics' })
  async getYearlyAttendanceHeatmap(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCalendarQueryDto,
  ) {
    return this.calendarService!.getYearlyHeatmap(userId, workspaceId, query);
  }

  @Get('attendance/calendar/matrix')
  @ApiOperation({ summary: 'Attendance Calendar: Paginated Organization-Wide Employee x Date Matrix' })
  async getOrganizationAttendanceMatrix(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCalendarQueryDto,
  ) {
    return this.calendarService!.getMatrix(userId, workspaceId, query);
  }

  @Get('attendance/calendar/day-detail')
  @ApiOperation({ summary: 'Attendance Calendar: Daily Attendance Detail, Interactive Timeline & Period Status' })
  async getAttendanceCalendarDayDetail(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceDayDetailQueryDto,
  ) {
    return this.calendarService!.getDayDetail(userId, workspaceId, query);
  }

  @Get('attendance/calendar/export')
  @ApiOperation({ summary: 'Attendance Calendar: Employee or Scoped Matrix Export (CSV or JSON)' })
  async exportAttendanceCalendar(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query() query: AttendanceCalendarQueryDto,
    @Query('format') format: string = 'csv',
    @Res({ passthrough: true }) res?: Response,
  ) {
    const mode = format?.toLowerCase() === 'json' ? 'json' : 'csv';
    const result = await this.calendarService!.exportCalendar(userId, workspaceId, query, mode);
    if (mode === 'csv' && 'csv' in result && res) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return result.csv;
    }
    return result;
  }

  @Get('attendance/calendar/views')
  @ApiOperation({ summary: 'Attendance Calendar: List Saved Views' })
  async listAttendanceCalendarViews(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.calendarService!.listSavedViews(userId, workspaceId);
  }

  @Post('attendance/calendar/views')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Attendance Calendar: Save Custom View or Filter Preset' })
  async createAttendanceCalendarView(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: SaveAttendanceCalendarViewDto,
  ) {
    return this.calendarService!.createSavedView(userId, workspaceId, dto);
  }

  @Delete('attendance/calendar/views/:viewId')
  @ApiOperation({ summary: 'Attendance Calendar: Delete Saved View' })
  async deleteAttendanceCalendarView(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('viewId') viewId: string,
  ) {
    return this.calendarService!.deleteSavedView(userId, workspaceId, viewId);
  }

  @Get('attendance/calendar/preferences')
  @ApiOperation({ summary: 'Attendance Calendar: Get Display Mode & Indicator Preferences' })
  async getAttendanceCalendarPreferences(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.calendarService!.getPreferences(userId, workspaceId);
  }

  @Put('attendance/calendar/preferences')
  @ApiOperation({ summary: 'Attendance Calendar: Save Display Mode & Indicator Preferences' })
  async updateAttendanceCalendarPreferences(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: UpdateAttendanceCalendarPreferencesDto,
  ) {
    return this.calendarService!.updatePreferences(userId, workspaceId, dto);
  }

  // --- Part 04 Verification, Trusted Devices, Review Queue & Retention (placed before :recordId wildcard) ---

  @Post('attendance/capture-challenges')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Issue Short-Lived Live Selfie / Optional Liveness Capture Challenge' })
  async issueCaptureChallenge(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: IssueCaptureChallengeDto,
  ) {
    let livenessMode: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER' = 'OFF';
    let ttlSeconds = 180;
    if (this.reconciliation) {
      const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, userId).catch(() => null);
      if (emp) {
        const eff = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, new Date()).catch(() => null);
        if (eff) {
          livenessMode = eff.livenessMode || 'OFF';
          ttlSeconds = eff.selfieChallengeTtlSeconds || 180;
        }
      }
    }
    return this.channelsService.issueCaptureChallenge(userId, workspaceId, {
      purpose: dto?.purpose,
      accessibilityFallback: dto?.accessibilityFallback,
      accessibilityReason: dto?.accessibilityReason,
      livenessMode,
      ttlSeconds,
    });
  }

  @Get('attendance/trusted-devices/me')
  @ApiOperation({ summary: 'List My Registered Trusted Attendance Devices' })
  async listMyTrustedDevices(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    if (!this.verificationService) return [];
    return this.verificationService.listMyDevices(userId, workspaceId);
  }

  @Post('attendance/trusted-devices/me')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register or Replace My Attendance Device' })
  async registerMyTrustedDevice(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: RegisterTrustedDeviceDto,
    @Req() req?: any,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Device trust service unavailable.' });
    }
    return this.verificationService.registerMyDevice(userId, workspaceId, dto, this.extractReqContext(req, dto));
  }

  @Post('attendance/trusted-devices/me/:deviceId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke or Report Lost My Trusted Device' })
  async revokeMyTrustedDevice(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('deviceId') deviceId: string,
    @Body() dto?: RevokeOwnDeviceDto,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Device trust service unavailable.' });
    }
    return this.verificationService.revokeOwnDevice(userId, workspaceId, deviceId, dto?.reason);
  }

  @Get('attendance/trusted-devices')
  @ApiOperation({ summary: 'List Workspace Employee Trusted Devices (Scope-Enforced)' })
  async listWorkspaceTrustedDevices(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('status') status?: string,
  ) {
    if (!this.verificationService) return [];
    return this.verificationService.listWorkspaceDevices(userId, workspaceId, { employeeId, status });
  }

  @Get('attendance/trusted-devices/:deviceId/activity')
  @ApiOperation({ summary: 'Get Trusted Attendance Device Punch Activity History (Scope & Privacy Enforced)' })
  async getTrustedDeviceActivity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('deviceId') deviceId: string,
    @Query('limit') limit?: string,
  ) {
    if (!this.verificationService) return { device: null, events: [] };
    return this.verificationService.getDeviceActivityHistory(userId, workspaceId, deviceId, limit ? Number(limit) : 50);
  }

  @Post('attendance/trusted-devices/:deviceId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, Revoke, or Block an Employee Attendance Device' })
  async decideTrustedDevice(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('deviceId') deviceId: string,
    @Body() dto: DecideDeviceTrustDto,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Device trust service unavailable.' });
    }
    return this.verificationService.decideDeviceTrust(userId, workspaceId, deviceId, dto);
  }

  @Get('attendance/verification-reviews')
  @ApiOperation({ summary: 'List Verification Exception & Risk Review Queue' })
  async listVerificationReviews(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('queueCategory') queueCategory?: string,
    @Query('riskLevel') riskLevel?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    if (!this.verificationService) return [];
    return this.verificationService.listVerificationReviews(userId, workspaceId, {
      status,
      queueCategory,
      riskLevel,
      employeeId,
    });
  }

  @Post('attendance/verification-reviews/:reviewId/decide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve, Reject, or Request Evidence on a Verification Exception' })
  async decideVerificationReview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: DecideVerificationReviewDto,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Verification review service unavailable.' });
    }
    return this.verificationService.decideVerificationReview(userId, workspaceId, reviewId, dto);
  }

  @Post('attendance/verification-reviews/:reviewId/appeal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit Employee Appeal for Flagged / Rejected Verification' })
  async appealVerificationReview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: AppealVerificationReviewDto,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Verification review service unavailable.' });
    }
    return this.verificationService.appealVerificationReview(userId, workspaceId, reviewId, dto.reason);
  }

  @Post('attendance/purge-expired-selfies')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Purge Retention-Expired Selfie Photos While Preserving Audit Outcomes' })
  async purgeExpiredSelfies(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    if (!this.verificationService) {
      if (this.authz) {
        await this.authz.assertPermission(userId, PermissionKey.ATTENDANCE_EVIDENCE_MANAGE, { workspaceId });
      } else {
        throw new ForbiddenException({
          code: 'ATTENDANCE_PURGE_FORBIDDEN',
          message: 'Administrator permission is required to purge expired selfie evidence.',
        });
      }
      return { purgedCount: 0, preservedHoldCount: 0 };
    }
    return this.verificationService.purgeExpiredSelfieEvidenceForWorkspace(userId, workspaceId);
  }

  @Get('attendance/:recordId/verification-timeline')
  @ApiOperation({ summary: 'Get Immutable Verification Evidence & Risk Timeline (Scope-Enforced)' })
  async getVerificationTimeline(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordId') recordId: string,
  ) {
    if (!this.verificationService) {
      throw new BadRequestException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Verification timeline service unavailable.' });
    }
    return this.verificationService.getVerificationTimeline(userId, workspaceId, recordId);
  }

  @Post('attendance/:recordId/resolve-discrepancy')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve or Waive an Attendance Discrepancy' })
  async resolveDiscrepancy(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordId') recordId: string,
    @Body() dto: ResolveDiscrepancyDto,
  ) {
    return this.attendanceService.resolveDiscrepancy(userId, workspaceId, recordId, dto);
  }

  @Post('attendance/:recordId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve Attendance Record' })
  async approveAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('recordId') recordId: string,
  ) {
    return this.attendanceService.approveAttendance(userId, workspaceId, recordId);
  }

  // --- Attendance 2.0 Channels: Selfie, Offline Sync, Punch Ledger, Bulk Corrections, QR & Devices ---

  @Post('attendance/selfie')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Upload Private Attendance Selfie Verification Photo' })
  async uploadAttendanceSelfie(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @UploadedFile() file: any,
    @Body() body?: Record<string, any>,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a selfie image under form field "file".' });
    }
    let eff: any = null;
    if (this.reconciliation) {
      const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, userId).catch(() => null);
      if (emp) {
        eff = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, new Date()).catch(() => null);
      } else {
        eff = await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null);
      }
    }
    return this.channelsService.uploadSelfie(userId, workspaceId, file, {
      challengeId: body?.challengeId || undefined,
      challengeNonce: body?.challengeNonce || undefined,
      captureSource: body?.captureSource || undefined,
      livenessScore: body?.livenessScore != null ? Number(body.livenessScore) : undefined,
      accessibilityFallback: body?.accessibilityFallback === true || body?.accessibilityFallback === 'true',
      accessibilityReason: body?.accessibilityReason || undefined,
      requireChallenge: Boolean(eff?.selfieChallengeRequired),
      requireLiveCapture: Boolean(eff?.selfieRequireLiveCapture),
      livenessMode: eff?.livenessMode || 'OFF',
      livenessMinConfidence: eff?.livenessMinConfidence ?? 0.8,
      livenessInconclusivePolicy: eff?.livenessInconclusivePolicy || 'FLAG_REVIEW',
      retentionDays: eff?.selfieRetentionDays ?? null,
      platformMaxRetentionDays: eff?.platformRestrictions?.maxSelfieRetentionDays ?? eff?.maxPlatformSelfieRetentionDays ?? null,
    });
  }

  @Get('attendance/selfie/:assetId')
  @ApiOperation({ summary: 'Authorized Private Attendance Selfie Download' })
  async getAttendanceSelfie(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('assetId') assetId: string,
    @Res() res: Response,
  ) {
    const { asset, stream, sizeBytes } = await this.channelsService.openSelfieStream(userId, workspaceId, assetId);
    const normMime = normalizeMimeType(asset.mimeType);
    const isSafeSelfie =
      SAFE_INLINE_IMAGE_MIMES.has(normMime) &&
      !isDangerousMimeType(normMime) &&
      !isBlockedFilename(asset.originalFileName);
    res.setHeader('Content-Type', isSafeSelfie ? normMime : 'application/octet-stream');
    if (sizeBytes !== undefined) res.setHeader('Content-Length', String(sizeBytes));
    res.setHeader(
      'Content-Disposition',
      buildSafeContentDisposition(isSafeSelfie ? 'inline' : 'attachment', asset.originalFileName || 'selfie.jpg'),
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; sandbox; script-src 'none'; object-src 'none'; style-src 'none'; frame-ancestors 'none'",
    );
    return stream.pipe(res);
  }

  @Post('attendance/offline-sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronize Queued Offline Attendance Punches Idempotently' })
  async syncOfflineAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: OfflineAttendanceSyncDto,
    @Req() req?: any,
  ) {
    return this.attendanceService.syncOfflineEvents(userId, workspaceId, dto, this.extractReqContext(req));
  }

  @Get('attendance/punch-events')
  @ApiOperation({ summary: 'List Immutable Raw Attendance Punch Events (Scope-Enforced)' })
  async listAttendancePunchEvents(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
    @Query('dateKey') dateKey?: string,
    @Query('limit') limit?: string,
  ) {
    return this.attendanceService.listPunchEvents(userId, workspaceId, {
      employeeId,
      dateKey,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('attendance/bulk-correct')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Bulk Regularize or Correct Multiple Attendance Records (Authorized & Audited)' })
  async bulkCorrectAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: BulkAttendanceCorrectionDto,
  ) {
    return this.attendanceService.bulkCorrections(userId, workspaceId, dto);
  }

  @Post('attendance/sweep-missing')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Scan Recent Open Punches & Flag Overdue Missing-Punch Discrepancies' })
  async sweepMissingPunches(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.runMissingPunchSweep(userId, workspaceId);
  }

  @Get('attendance/automation/overview')
  @ApiOperation({ summary: 'List Attendance Automation Capabilities, Active Rules & Recent Events' })
  async getAttendanceAutomationOverview(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceAutomation.getOverview(userId, workspaceId);
  }

  @Post('attendance/automation/sweep')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run Attendance Automation Sweeps (Shift Reminders, Missing Checkouts & Repeated Exceptions)' })
  async runAttendanceAutomationSweep(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body()
    body?: {
      shiftReminderLeadMinutes?: number;
      repeatedExceptionThreshold?: number;
      repeatedExceptionWindowDays?: number;
    },
  ) {
    return this.attendanceAutomation.triggerWorkspaceSweep(userId, workspaceId, body);
  }

  @Get('attendance/qr-terminals')
  @ApiOperation({ summary: 'List Office / Branch QR Attendance Terminals' })
  async listQrTerminals(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.channelsService.listQrTerminals(userId, workspaceId);
  }

  @Get('attendance/qr-terminals/history')
  @ApiOperation({ summary: 'List Office / Branch QR Verification Scan History (Scope-Enforced)' })
  async listQrVerificationHistory(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('terminalId') terminalId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.channelsService.listQrVerificationHistory(userId, workspaceId, {
      terminalId,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Post('attendance/qr-terminals')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create Office / Branch QR Attendance Terminal' })
  async createQrTerminal(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateQrTerminalDto,
  ) {
    return this.channelsService.createQrTerminal(userId, workspaceId, dto);
  }

  @Patch('attendance/qr-terminals/:terminalId/toggle')
  @ApiOperation({ summary: 'Enable or Disable Office QR Terminal' })
  async toggleQrTerminal(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('terminalId') terminalId: string,
    @Body() body: { isActive: boolean },
  ) {
    return this.channelsService.setQrTerminalActive(userId, workspaceId, terminalId, Boolean(body?.isActive));
  }

  @Post('attendance/qr-terminals/:terminalId/token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Issue Expiring HMAC-Signed Office QR Code Token' })
  async issueQrToken(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('terminalId') terminalId: string,
    @Query('action') action?: 'CHECK_IN' | 'CHECK_OUT',
  ) {
    return this.channelsService.issueQrToken(userId, workspaceId, terminalId, {
      action: action === 'CHECK_IN' || action === 'CHECK_OUT' ? action : null,
    });
  }

  @Get('attendance/device-adapters')
  @ApiOperation({ summary: 'List Registered Biometric / Device Push Adapters' })
  async listDeviceAdapters(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.channelsService.listDeviceAdapters(userId, workspaceId);
  }

  @Post('attendance/device-adapters')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register Extensible Biometric / External Attendance Device Adapter' })
  async createDeviceAdapter(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateDeviceAdapterDto,
  ) {
    return this.channelsService.createDeviceAdapter(userId, workspaceId, dto);
  }

  @Get('attendance/credentials')
  @ApiOperation({ summary: 'List Employee Biometric / Device Credential Mappings' })
  async listEmployeeCredentials(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.channelsService.listEmployeeCredentials(userId, workspaceId, employeeId);
  }

  @Post('attendance/credentials')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Enroll Employee Biometric Badge / Device ID Credential' })
  async enrollEmployeeCredential(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: EnrollEmployeeCredentialDto,
  ) {
    return this.channelsService.enrollEmployeeCredential(userId, workspaceId, dto);
  }

  @Delete('attendance/credentials/:credentialId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke Employee Biometric / Device Credential' })
  async revokeEmployeeCredential(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('credentialId') credentialId: string,
  ) {
    return this.channelsService.revokeEmployeeCredential(userId, workspaceId, credentialId);
  }

  // --- Leave Management ---

  @Get('leave-requests')
  @ApiOperation({ summary: 'List Workspace Leave Requests (Scope-Enforced)' })
  async listLeaveRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('userId') targetUserId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.leaveService.listLeaveRequests(userId, workspaceId, {
      status,
      userId: targetUserId,
      employeeId,
      departmentId,
    });
  }

  @Post('leave-requests')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Submit Leave Request' })
  async createLeaveRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.leaveService.createLeaveRequest(userId, workspaceId, dto);
  }

  @Post('leave-requests/:leaveId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve Leave Request' })
  async approveLeaveRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('leaveId') leaveId: string,
    @Body() dto?: ReviewLeaveRequestDto,
  ) {
    return this.leaveService.approveLeaveRequest(userId, workspaceId, leaveId, dto);
  }

  @Post('leave-requests/:leaveId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject Leave Request' })
  async rejectLeaveRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('leaveId') leaveId: string,
    @Body() dto?: ReviewLeaveRequestDto,
  ) {
    return this.leaveService.rejectLeaveRequest(userId, workspaceId, leaveId, dto);
  }

  @Post('leave-requests/:leaveId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel Pending Leave Request' })
  async cancelLeaveRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Param('leaveId') leaveId: string,
  ) {
    return this.leaveService.cancelLeaveRequest(userId, workspaceId, leaveId);
  }
}
