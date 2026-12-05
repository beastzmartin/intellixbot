import { Module } from '@nestjs/common';
import { EmployeesService } from './services/employees.service';
import { AttendanceService } from './services/attendance.service';
import { AttendanceReconciliationService } from './services/attendance-reconciliation.service';
import { LeaveService } from './services/leave.service';
import { HrController } from './controllers/hr.controller';

@Module({
  controllers: [HrController],
  providers: [EmployeesService, AttendanceReconciliationService, AttendanceService, LeaveService],
  exports: [EmployeesService, AttendanceReconciliationService, AttendanceService, LeaveService],
})
export class HrModule {}
