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
import { AttendanceService } from '../services/attendance.service';
import { LeaveService } from '../services/leave.service';
import {
  CreateEmployeeDto,
  UpdateEmployeeDto,
  CheckInDto,
  ManualAttendanceDto,
  UpdateAttendanceSettingsDto,
  CreateAttendanceCorrectionDto,
  DecideAttendanceCorrectionDto,
  ResolveDiscrepancyDto,
  CreateLeaveRequestDto,
  ReviewLeaveRequestDto,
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
    @Body() dto?: { notes?: string },
  ) {
    return this.attendanceService.startBreak(userId, workspaceId, dto?.notes);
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

  // --- Leave Management ---

  @Get('leave-requests')
  @ApiOperation({ summary: 'List Workspace Leave Requests (Scope-Enforced)' })
  async listLeaveRequests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Query('status') status?: string,
    @Query('userId') targetUserId?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.leaveService.listLeaveRequests(userId, workspaceId, {
      status,
      userId: targetUserId,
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
