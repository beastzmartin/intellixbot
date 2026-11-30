import { Module } from '@nestjs/common';
import { EmployeesService } from './services/employees.service';
import { AttendanceService } from './services/attendance.service';
import { LeaveService } from './services/leave.service';
import { HrController } from './controllers/hr.controller';

@Module({
  controllers: [HrController],
  providers: [EmployeesService, AttendanceService, LeaveService],
  exports: [EmployeesService, AttendanceService, LeaveService],
})
export class HrModule {}
