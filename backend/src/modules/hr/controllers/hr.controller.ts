import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Post,
  Put,
  Patch,
  Param,
  Body,
  Query,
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
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { EmployeesService } from '../services/employees.service';
import { AttendanceAutomationService } from '../services/attendance-automation.service';
import { AttendanceChannelsService } from '../services/attendance-channels.service';
import { AttendanceService } from '../services/attendance.service';
import { LeaveService } from '../services/leave.service';
import {
  BulkAttendanceCorrectionDto,
  CheckInDto,
  CreateAttendanceCorrectionDto,
  CreateDeviceAdapterDto,
  CreateEmployeeDto,
  CreateLeaveRequestDto,
  CreateQrTerminalDto,
  DecideAttendanceCorrectionDto,
  EnrollEmployeeCredentialDto,
  ManualAttendanceDto,
  OfflineAttendanceSyncDto,
  ResolveDiscrepancyDto,
  ReviewLeaveRequestDto,
  UpdateAttendanceSettingsDto,
  UpdateEmployeeDto,
  UpdateLocationConsentDto,
} from '../dto/hr.dto';

@ApiTags('Employees, Attendance & Leave')
@Controller('workspaces/:workspaceId')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class HrController {
  constructor(
    private readonly employeesService: EmployeesService,
    private readonly attendanceService: AttendanceService,
    private readonly leaveService: LeaveService,
    private readonly channelsService: AttendanceChannelsService,
    private readonly attendanceAutomation: AttendanceAutomationService,
  ) {}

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
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a document under form field "file".' });
    }
    return this.employeesService.uploadEmployeeDocument(userId, workspaceId, employeeId, file);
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
    res.setHeader('Content-Type', asset.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.setHeader(
      'Content-Disposition',
      `${inline === '1' || inline === 'true' ? 'inline' : 'attachment'}; filename="${encodeURIComponent(asset.originalFileName || 'document')}"`,
    );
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
  ) {
    return this.attendanceService.listAttendance(userId, workspaceId, {
      from,
      to,
      userId: targetUserId,
      employeeId,
      departmentId,
      status,
      discrepancyStatus,
    });
  }

  @Post('attendance/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check In for Current Shift' })
  async checkIn(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
  ) {
    return this.attendanceService.checkIn(userId, workspaceId, dto);
  }

  @Post('attendance/check-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check Out for Current Shift' })
  async checkOut(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
  ) {
    return this.attendanceService.checkOut(userId, workspaceId, dto);
  }

  @Post('attendance/break-start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Start Break Session' })
  async startBreak(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: { notes?: string; breakCategory?: string },
  ) {
    return this.attendanceService.startBreak(userId, workspaceId, dto?.notes, 'WEB', undefined, dto?.breakCategory);
  }

  @Post('attendance/break-end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'End Active Break Session' })
  async endBreak(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.attendanceService.endBreak(userId, workspaceId);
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
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a selfie image under form field "file".' });
    }
    return this.channelsService.uploadSelfie(userId, workspaceId, file);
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
    res.setHeader('Content-Type', asset.mimeType || 'image/jpeg');
    if (sizeBytes !== undefined) res.setHeader('Content-Length', String(sizeBytes));
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(asset.originalFileName || 'selfie.jpg')}"`);
    return stream.pipe(res);
  }

  @Post('attendance/offline-sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Synchronize Queued Offline Attendance Punches Idempotently' })
  async syncOfflineAttendance(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto: OfflineAttendanceSyncDto,
  ) {
    return this.attendanceService.syncOfflineEvents(userId, workspaceId, dto);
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
  ) {
    return this.channelsService.issueQrToken(userId, workspaceId, terminalId);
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
