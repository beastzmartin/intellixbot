import { DataRetentionModule } from '../data-retention/data-retention.module';
import { Module } from '@nestjs/common';
import { BackupsModule } from '../backups/backups.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { AffiliatesService } from './billing/affiliates.service';
import { BillingService } from './billing/billing.service';
import { CouponsService } from './billing/coupons.service';
import { CheckoutService } from './billing/checkout.service';
import { RazorpayGateway, StripeGateway } from './billing/gateways';
import {
  AffiliateController, AnnouncementsController, BillingController, PaymentWebhookController, PublicController,
  SupportAccessController, SupportController,
} from './customer/customer.controllers';
import { PortalService } from './customer/portal.service';
import { WalletAlertService } from './customer/wallet-alert.service';
import { AnnouncementsService } from './platform/announcements.service';
import { AttendanceGovernanceService } from './platform/attendance-governance.service';
import { CommerceService } from './platform/commerce.service';
import { PlatformDirectoryService } from './platform/directory.service';
import { ImpersonationService } from './platform/impersonation.service';
import { ImpersonationSessionController } from './platform/impersonation-session.controller';
import { OperationsService } from './platform/operations.service';
import { PlatformAdminController } from './platform/platform.controller';
import { PlatformNotificationsController } from './platform/platform-notifications.controller';
import { PlatformAdminGuard } from './platform/platform-admin.guard';
import { SaasSchedulerService } from './platform/saas-scheduler.service';
import { SupportService } from './platform/support.service';
import { BillingAnalyticsService } from './modular/billing-analytics.service';
import { ManualPaymentsService } from './modular/manual-payments.service';
import { ModularAdminService } from './modular/modular-admin.service';
import { ModularBillingService } from './modular/modular-billing.service';
import { ModularPortalService } from './modular/modular-portal.service';
import { ModularSubscriptionService } from './modular/modular-subscription.service';
import { ModularBillingController, PlatformBillingController } from './modular/modular.controllers';
import { PlatformTeamService } from './platform/team.service';
import { BillingConsoleService } from './platform/billing-console.service';
import { SubscriptionCompositionService } from './commerce/subscription-composition.service';
import { CommerceMigrationService } from './commerce/commerce-migration.service';

@Module({
  imports: [WorkspacesModule, DataRetentionModule, BackupsModule],
  controllers: [
    PlatformAdminController, PlatformNotificationsController, BillingController, SupportController, SupportAccessController, AffiliateController,
    AnnouncementsController, ImpersonationSessionController, PublicController, PaymentWebhookController, ModularBillingController, PlatformBillingController,
  ],
  providers: [
    AffiliatesService, AnnouncementsService, CheckoutService, AttendanceGovernanceService, BillingService, CommerceService, CouponsService, OperationsService,
    ImpersonationService, PlatformAdminGuard, PlatformDirectoryService, PlatformTeamService, PortalService, WalletAlertService, RazorpayGateway,
    SaasSchedulerService, StripeGateway, SupportService, BillingAnalyticsService, ManualPaymentsService, ModularAdminService,
    ModularBillingService, ModularPortalService, ModularSubscriptionService, SubscriptionCompositionService, CommerceMigrationService, BillingConsoleService,
  ],
  exports: [SubscriptionCompositionService, CommerceMigrationService],
})
export class SaasModule {}
