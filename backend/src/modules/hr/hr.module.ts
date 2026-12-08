import { Module, forwardRef } from '@nestjs/common';
import { LocationIntelligenceModule } from '../location-intelligence/location-intel.module';
import { EmployeesService } from './services/employees.service';
import { AttendanceChannelsService } from './services/attendance-channels.service';
import { AttendanceVerificationService } from './services/attendance-verification.service';
import { AttendanceService } from './services/attendance.service';
import { AttendanceReconciliationService } from './services/attendance-reconciliation.service';
import { AttendanceAutomationService } from './services/attendance-automation.service';
import { AttendancePoliciesService } from './services/attendance-policies.service';
import { AttendanceCommandCenterService } from './services/attendance-command-center.service';
import { AttendanceCalendarService } from './services/attendance-calendar.service';
import { AttendanceOperationsService } from './services/attendance-operations.service';
import { FieldWorkforceService } from './services/field-workforce.service';
import { LeaveService } from './services/leave.service';
import { FieldWorkforceController } from './controllers/field-workforce.controller';
import { HrController } from './controllers/hr.controller';
import { AttendanceWebhookController } from './controllers/attendance-webhook.controller';
import { AttendancePoliciesController } from './controllers/attendance-policies.controller';
import { AttendanceOperationsController } from './controllers/attendance-operations.controller';

@Module({
  imports: [forwardRef(() => LocationIntelligenceModule)],
  controllers: [
    FieldWorkforceController,
    AttendanceOperationsController,
    HrController,
    AttendanceWebhookController,
    AttendancePoliciesController,
  ],
  providers: [
    EmployeesService,
    AttendanceReconciliationService,
    AttendanceChannelsService,
    AttendanceVerificationService,
    AttendanceService,
    AttendanceAutomationService,
    AttendancePoliciesService,
    AttendanceCommandCenterService,
    AttendanceCalendarService,
    AttendanceOperationsService,
    FieldWorkforceService,
    LeaveService,
  ],
  exports: [
    EmployeesService,
    AttendanceReconciliationService,
    AttendanceChannelsService,
    AttendanceVerificationService,
    AttendanceService,
    AttendanceAutomationService,
    AttendancePoliciesService,
    AttendanceCommandCenterService,
    AttendanceCalendarService,
    AttendanceOperationsService,
    FieldWorkforceService,
    LeaveService,
  ],
})
export class HrModule {}
