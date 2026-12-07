import { Module } from '@nestjs/common';
import { EmployeesService } from './services/employees.service';
import { AttendanceChannelsService } from './services/attendance-channels.service';
import { AttendanceService } from './services/attendance.service';
import { AttendanceReconciliationService } from './services/attendance-reconciliation.service';
import { AttendanceAutomationService } from './services/attendance-automation.service';
import { AttendancePoliciesService } from './services/attendance-policies.service';
import { LeaveService } from './services/leave.service';
import { HrController } from './controllers/hr.controller';
import { AttendanceWebhookController } from './controllers/attendance-webhook.controller';
import { AttendancePoliciesController } from './controllers/attendance-policies.controller';

@Module({
  controllers: [HrController, AttendanceWebhookController, AttendancePoliciesController],
  providers: [
    EmployeesService,
    AttendanceReconciliationService,
    AttendanceChannelsService,
    AttendanceService,
    AttendanceAutomationService,
    AttendancePoliciesService,
    LeaveService,
  ],
  exports: [
    EmployeesService,
    AttendanceReconciliationService,
    AttendanceChannelsService,
    AttendanceService,
    AttendanceAutomationService,
    AttendancePoliciesService,
    LeaveService,
  ],
})
export class HrModule {}
