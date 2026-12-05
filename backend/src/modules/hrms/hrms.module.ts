import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { HrmsController } from './controllers/hrms.controller';
import { HrmsPayrollController } from './controllers/hrms-payroll.controller';
import { HrmsAccessService } from './services/hrms-access.service';
import { HrmsAuditService } from './services/hrms-audit.service';
import { HrmsCompensationService } from './services/hrms-compensation.service';
import { HrmsDocumentsService } from './services/hrms-documents.service';
import { HrmsEmployeesService } from './services/hrms-employees.service';
import { HrmsExpensesBenefitsService } from './services/hrms-expenses-benefits.service';
import { HrmsLeaveService } from './services/hrms-leave.service';
import { HrmsOrgService } from './services/hrms-org.service';
import { HrmsPayrollPdfService } from './services/hrms-payroll-pdf.service';
import { HrmsPayrollRunsService } from './services/hrms-payroll-runs.service';
import { HrmsPoliciesService } from './services/hrms-policies.service';
import { HrmsSettingsService } from './services/hrms-settings.service';
import { HrmsShiftsHolidaysService } from './services/hrms-shifts-holidays.service';
import { HrmsStatutoryService } from './services/hrms-statutory.service';
import { HrmsWorkforceCoordinatorService } from './services/hrms-workforce-coordinator.service';

@Module({
  imports: [AuthModule, forwardRef(() => ApprovalsModule)],
  controllers: [HrmsController, HrmsPayrollController],
  providers: [
    HrmsAccessService,
    HrmsAuditService,
    HrmsEmployeesService,
    HrmsOrgService,
    HrmsDocumentsService,
    HrmsSettingsService,
    HrmsLeaveService,
    HrmsShiftsHolidaysService,
    HrmsPoliciesService,
    HrmsStatutoryService,
    HrmsCompensationService,
    HrmsExpensesBenefitsService,
    HrmsPayrollRunsService,
    HrmsPayrollPdfService,
    HrmsWorkforceCoordinatorService,
  ],
  exports: [
    HrmsAccessService,
    HrmsAuditService,
    HrmsEmployeesService,
    HrmsOrgService,
    HrmsDocumentsService,
    HrmsSettingsService,
    HrmsLeaveService,
    HrmsShiftsHolidaysService,
    HrmsPoliciesService,
    HrmsStatutoryService,
    HrmsCompensationService,
    HrmsExpensesBenefitsService,
    HrmsPayrollRunsService,
    HrmsPayrollPdfService,
  ],
})
export class HrmsModule {}
