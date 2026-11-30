import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Post,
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
    @Query('departmentId') departmentId?: string,
    @Query('status') status?: string,
  ) {
    return this.attendanceService.listAttendance(userId, workspaceId, {
      from,
      to,
      userId: targetUserId,
      departmentId,
      status,
    });
  }

  @Post('attendance/check-in')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check In for Today' })
  async checkIn(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
  ) {
    return this.attendanceService.checkIn(userId, workspaceId, dto);
  }

  @Post('attendance/check-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check Out for Today' })
  async checkOut(
    @CurrentUser('id') userId: string,
    @Param('workspaceId') workspaceId: string,
    @Body() dto?: CheckInDto,
  ) {
    return this.attendanceService.checkOut(userId, workspaceId, dto);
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
