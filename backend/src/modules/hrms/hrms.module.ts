import { Module, forwardRef } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ApprovalsModule } from '../approvals/approvals.module';
import { HrModule } from '../hr/hr.module';
import { HrmsController } from './controllers/hrms.controller';
import { HrmsLifecycleController } from './controllers/hrms-lifecycle.controller';
import { HrmsPayrollController } from './controllers/hrms-payroll.controller';
import { HrmsPortalAdminController } from './controllers/hrms-portal-admin.controller';
import { HrmsPublicCareersController } from './controllers/hrms-public-careers.controller';
import { MyWorkplaceController } from './controllers/my-workplace.controller';
import { HrmsExpenseAiService } from './services/hrms-expense-ai.service';
import { HrmsAccessService } from './services/hrms-access.service';
import { HrmsAnalyticsService } from './services/hrms-analytics.service';
import { HrmsAssetsHelpdeskService } from './services/hrms-assets-helpdesk.service';
import { HrmsAttendancePeriodService } from './services/hrms-attendance-period.service';
import { HrmsAuditService } from './services/hrms-audit.service';
import { HrmsAutomationService } from './services/hrms-automation.service';
import { HrmsCompensationService } from './services/hrms-compensation.service';
import { HrmsDocumentsService } from './services/hrms-documents.service';
import { HrmsEmployeesService } from './services/hrms-employees.service';
import { HrmsExpensesBenefitsService } from './services/hrms-expenses-benefits.service';
import { HrmsLearningService } from './services/hrms-learning.service';
import { HrmsLeaveService } from './services/hrms-leave.service';
import { HrmsOffboardingService } from './services/hrms-offboarding.service';
import { HrmsOnboardingService } from './services/hrms-onboarding.service';
import { HrmsOrgService } from './services/hrms-org.service';
import { HrmsPayrollPdfService } from './services/hrms-payroll-pdf.service';
import { HrmsPayrollRunsService } from './services/hrms-payroll-runs.service';
import { HrmsPerformanceService } from './services/hrms-performance.service';
import { HrmsPoliciesService } from './services/hrms-policies.service';
import { HrmsRecruitmentService } from './services/hrms-recruitment.service';
import { HrmsSchedulingService } from './services/hrms-scheduling.service';
import { HrmsSelfServiceService } from './services/hrms-self-service.service';
import { HrmsSettingsService } from './services/hrms-settings.service';
import { HrmsShiftsHolidaysService } from './services/hrms-shifts-holidays.service';
import { HrmsStatutoryService } from './services/hrms-statutory.service';
import { HrmsWorkforceCoordinatorService } from './services/hrms-workforce-coordinator.service';
import { HrmsWorkforceIntegrationService } from './services/hrms-workforce-integration.service';
import { MyWorkplaceService } from './services/my-workplace.service';

@Module({
  imports: [AuthModule, HrModule, forwardRef(() => ApprovalsModule)],
  controllers: [
    HrmsController,
    HrmsPayrollController,
    HrmsLifecycleController,
    HrmsPortalAdminController,
    HrmsPublicCareersController,
    MyWorkplaceController,
  ],
  providers: [
    HrmsExpenseAiService,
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
    HrmsRecruitmentService,
    HrmsOnboardingService,
    HrmsPerformanceService,
    HrmsLearningService,
    HrmsAssetsHelpdeskService,
    HrmsOffboardingService,
    HrmsSelfServiceService,
    HrmsAnalyticsService,
    HrmsAutomationService,
    HrmsAttendancePeriodService,
    HrmsSchedulingService,
    HrmsWorkforceCoordinatorService,
    HrmsWorkforceIntegrationService,
    MyWorkplaceService,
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
    HrmsSchedulingService,
    HrmsPoliciesService,
    HrmsStatutoryService,
    HrmsCompensationService,
    HrmsExpensesBenefitsService,
    HrmsPayrollRunsService,
    HrmsPayrollPdfService,
    HrmsRecruitmentService,
    HrmsOnboardingService,
    HrmsPerformanceService,
    HrmsLearningService,
    HrmsAssetsHelpdeskService,
    HrmsOffboardingService,
    HrmsSelfServiceService,
    HrmsAnalyticsService,
    HrmsAutomationService,
    HrmsAttendancePeriodService,
    HrmsWorkforceIntegrationService,
    MyWorkplaceService,
  ],
})
export class HrmsModule {}
