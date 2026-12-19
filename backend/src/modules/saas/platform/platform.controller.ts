import { DataRetentionService } from '../../data-retention/data-retention.service';
import { RetentionModeDto } from '../../data-retention/data-retention.dto';
import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { BillingService } from '../billing/billing.service';
import { AnnouncementsService } from './announcements.service';
import { AttendanceGovernanceService } from './attendance-governance.service';
import { CommerceService } from './commerce.service';
import { PlatformDirectoryService } from './directory.service';
import { OperationsService } from './operations.service';
import { Admin, AdminContext, Can, PlatformController, Sensitive } from './platform-admin.guard';
import {
  AdjustUserWalletDto, AdminCustomerDto, AdminDto, AdminUpdateDto, AffiliateUpdateDto, AnnouncementDto, AssignPlanDto, AssignUserPlanDto,
  AttendanceAuditQueryDto, AttendanceWorkspaceMaintenanceDto, AttendanceWorkspacesQueryDto, AuthLogQueryDto, CouponDto,
  CreateCustomerWorkspaceDto, CreateUserDto, ExtendTrialDto, FlagDto, ListQuery, NoteDto, OfflinePaymentDto,
  OverridesDto, PayoutUpdateDto, PlanDto, PlanStatusDto, PlatformRoleDto, ReasonDto, ImpersonateDto, RefundDto, RollbackDto,
  SettingsDto, SupportAccessDto, TicketReplyDto, TicketUpdateDto, TogglePlatformIntegrationDto,
  UpdateAttendancePlatformDto, UpdatePlanDto, UpdatePlatformIntegrationDto, UpdateWorkspaceAttendanceGovernanceDto,
  IntegrationAuditQueryDto, UsageRateDto, WalletAdjustDto, WalletAlertDto,
} from './platform.dto';
import { PlatformIntegrationsService } from '../../integrations/platform-integrations.service';
import { SupportService } from './support.service';
import { ImpersonationService } from './impersonation.service';
import { PlatformTeamService } from './team.service';

@ApiTags('Platform Administration')
@PlatformController()
@Controller('platform')
export class PlatformAdminController {
  constructor(
    private readonly directory: PlatformDirectoryService,
    private readonly ops: OperationsService,
    private readonly commerce: CommerceService,
    private readonly team: PlatformTeamService,
    private readonly support: SupportService,
    private readonly announcements: AnnouncementsService,
    private readonly billing: BillingService,
    private readonly integrationsService: PlatformIntegrationsService,
    private readonly attendanceGov: AttendanceGovernanceService,
    private readonly impersonation: ImpersonationService,
    private readonly retention: DataRetentionService,
  ) { }

  @Get('me') @ApiOperation({ summary: 'Current administrator and permissions' })
  me(@Admin() a: AdminContext) {
    return { label: a.label, roleKey: a.roleKey, roleName: a.roleName, isPrimaryOwner: a.isPrimaryOwner, permissions: a.permissions };
  }
  @Get('search') search(@Admin() a: AdminContext, @Query() q: ListQuery) {
    return this.directory.search(a, q.search || '');
  }

  // Overview
  @Get('overview') @Can('analytics.read') overview() { return this.ops.overview(); }
  @Get('trends') @Can('analytics.read') trends(@Query() q: ListQuery) { return this.ops.trends(q.limit || 12); }
  @Get('health') @Can('health.read') health() { return this.ops.health(); }
  @Post('health/recover-stale-jobs') @Can('jobs.manage') @Sensitive() @ApiOperation({ summary: 'Release expired stale background worker locks safely with audit logging' }) recoverStaleJobs(@Admin() a: AdminContext, @Body() d: ReasonDto) { return this.ops.recoverStaleClaims(a, d.reason); }
  @Post('health/check-backups') @Can('health.read') @ApiOperation({ summary: 'Evaluate offsite backup freshness & restore-drill state now' }) checkBackups(@Admin() a: AdminContext) { return this.ops.checkBackupAlerts(a); }

  // Users
  @Get('users') @Can('users.read') users(@Query() q: ListQuery) { return this.directory.users(q); }
  @Get('users/:id') @Can('users.read') user(@Param('id') id: string) { return this.directory.user(id); }
  @Get('users/:id/security-events') @Can('users.security') userEvents(@Param('id') id: string, @Query() q: ListQuery) { return this.directory.securityEvents(id, q); }
  @Post('users') @Can('users.manage') createUser(@Admin() a: AdminContext, @Body() d: CreateUserDto) { return this.directory.createUser(a, d); }
  @Post('users/:id/resend-verification') @Can('users.manage') resend(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.resendInvite(a, id, d.reason); }
  @Post('users/:id/request-recovery') @Can('users.security') @Throttle({ default: { ttl: 60000, limit: 10 } }) recovery(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.requestRecovery(a, id, d.reason); }
  @Post('users/:id/revoke-sessions') @Can('users.security') @Sensitive() revoke(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.revokeSessions(a, id, d.reason); }
  @Post('users/:id/impersonate') @Can('users.impersonate') @Sensitive() @Throttle({ default: { ttl: 60000, limit: 10 } })
  @ApiOperation({ summary: 'Start "log in as" for a user; returns a one-time code the admin browser redeems within 60 seconds' })
  impersonate(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ImpersonateDto) { return this.impersonation.issue(a, id, d); }
  @Get('impersonations') @Can('users.impersonate') impersonations(@Query('userId') userId?: string, @Query('limit') limit?: string) {
    return this.impersonation.list({ userId, limit: limit ? Number(limit) : undefined });
  }
  @Post('users/:id/suspend') @Can('users.manage') @Sensitive() suspendUser(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.suspendUser(a, id, d.reason); }
  @Post('users/:id/reactivate') @Can('users.manage') @Sensitive() reactivateUser(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.reactivateUser(a, id, d.reason); }
  @Post('users/:id/subscription/assign') @Can('subscriptions.manage') @Sensitive() assignUserPlan(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AssignUserPlanDto) { return this.commerce.assignUserPlan(a, id, d); }
  @Post('users/:id/wallet/adjust') @Can('wallets.adjust') @Sensitive() adjustUserWallet(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AdjustUserWalletDto) { return this.commerce.adjustUserWallet(a, id, d); }

  // Workspaces
  @Get('workspaces') @Can('workspaces.read') workspaces(@Query() q: ListQuery) { return this.directory.listWorkspaces(q); }
  @Get('workspaces/:id') @Can('workspaces.read') workspace(@Param('id') id: string) { return this.directory.workspace(id); }
  @Post('workspaces') @Can('workspaces.manage') createWorkspace(@Admin() a: AdminContext, @Body() d: CreateCustomerWorkspaceDto) { return this.directory.createWorkspace(a, d); }
  @Post('workspaces/:id/suspend') @Can('workspaces.manage') @Sensitive() suspendWs(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.suspendWorkspace(a, id, d.reason); }
  @Post('workspaces/:id/reactivate') @Can('workspaces.manage') @Sensitive() reactivateWs(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.reactivateWorkspace(a, id, d.reason); }
  @Post('workspaces/:id/archive') @Can('workspaces.manage') @Sensitive() archiveWs(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.directory.archiveWorkspace(a, id, d.reason); }
  @Get('invitations') @Can('users.read') invitations(@Query() q: ListQuery) { return this.directory.invitations(q); }

  // Customers
  @Get('customers') @Can('customers.read') customers(@Query() q: ListQuery) { return this.directory.customers(q); }
  @Get('customers/:id') @Can('customers.read') customer(@Param('id') id: string) { return this.directory.customer(id); }
  @Patch('customers/:id') @Can('customers.manage') updateCustomer(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AdminCustomerDto) { return this.directory.updateCustomer(a, id, d); }
  @Post('customers/:id/notes') @Can('customers.manage') note(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: NoteDto) { return this.directory.addNote(a, id, d.body); }

  // Plans & entitlements
  @Get('entitlements') @Can('plans.read') catalog() { return this.commerce.catalog(); }
  @Get('plans') @Can('plans.read') plans() { return this.commerce.plans(); }
  @Post('plans') @Can('plans.manage') createPlan(@Admin() a: AdminContext, @Body() d: PlanDto) { return this.commerce.createPlan(a, d); }
  @Put('plans/:id') @Can('plans.manage') @Sensitive() updatePlan(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: UpdatePlanDto) { return this.commerce.updatePlan(a, id, d); }
  @Post('plans/:id/duplicate') @Can('plans.manage') dup(@Admin() a: AdminContext, @Param('id') id: string) { return this.commerce.duplicatePlan(a, id); }
  @Post('plans/:id/status') @Can('plans.manage') @Sensitive() planStatus(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: PlanStatusDto) { return this.commerce.setPlanStatus(a, id, d.status, d.reason); }

  // Subscriptions
  @Get('subscriptions') @Can('subscriptions.read') subs(@Query() q: ListQuery) { return this.commerce.listSubscriptions(q); }
  @Post('workspaces/:id/subscription/assign') @Can('subscriptions.manage') @Sensitive() assign(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AssignPlanDto) { return this.commerce.assignPlan(a, id, d); }
  @Post('workspaces/:id/subscription/extend-trial') @Can('subscriptions.manage') @Sensitive() trial(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ExtendTrialDto) { return this.commerce.extendTrial(a, id, d); }
  @Put('workspaces/:id/subscription/overrides') @Can('subscriptions.manage') @Sensitive() overrides(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: OverridesDto) { return this.commerce.setOverrides(a, id, d); }
  @Post('workspaces/:id/subscription/suspend') @Can('subscriptions.manage') @Sensitive() suspendSub(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.commerce.suspendSubscription(a, id, d.reason); }
  @Post('workspaces/:id/subscription/reactivate') @Can('subscriptions.manage') @Sensitive() reactivateSub(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.commerce.reactivateSubscription(a, id, d.reason); }
  @Post('workspaces/:id/subscription/cancel') @Can('subscriptions.manage') @Sensitive() cancelSub(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.commerce.cancelSubscription(a, id, d.reason); }

  // Payments
  @Get('payments') @Can('payments.read') payments(@Query() q: ListQuery) { return this.commerce.payments(q); }
  @Get('payment-events') @Can('payments.read') paymentEvents(@Query() q: ListQuery) { return this.commerce.paymentEvents(q); }
  @Get('invoices') @Can('payments.read') invoices(@Query() q: ListQuery) { return this.commerce.invoices(q); }
  @Post('workspaces/:id/offline-payments') @Can('payments.manage') @Sensitive() offline(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: OfflinePaymentDto) { return this.commerce.recordOffline(a, id, d); }
  @Post('payments/:id/reconcile') @HttpCode(200) @Can('payments.manage') async reconcile(@Param('id') id: string) { const p = await this.billing.reconcile(id); return { id: p.id, status: p.status, failureMessage: p.failureMessage }; }
  @Post('payments/:id/refund') @Can('payments.refund') @Sensitive() refund(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: RefundDto) { return this.billing.refund(a, id, d.amountMinor, d.reason, d.idempotencyKey); }

  // Coupons
  @Get('coupons') @Can('coupons.read') coupons(@Query() q: ListQuery) { return this.commerce.couponList(q); }
  @Post('coupons') @Can('coupons.manage') createCoupon(@Admin() a: AdminContext, @Body() d: CouponDto) { return this.commerce.saveCoupon(a, d); }
  @Put('coupons/:id') @Can('coupons.manage') updateCoupon(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: CouponDto) { return this.commerce.saveCoupon(a, d, id); }
  @Get('coupons/:id/redemptions') @Can('coupons.read') redemptions(@Param('id') id: string) { return this.commerce.redemptions(id); }

  // Wallets & usage
  @Get('wallets') @Can('wallets.read') wallets(@Query() q: ListQuery) { return this.commerce.walletList(q); }
  @Get('wallet-transactions') @Can('wallets.read') ledger(@Query() q: ListQuery) { return this.commerce.ledger(q); }
  @Post('workspaces/:id/wallet/adjust') @Can('wallets.adjust') @Sensitive() adjust(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: WalletAdjustDto) { return this.commerce.adjustWallet(a, id, d); }
  @Put('workspaces/:id/wallet/alert') @Can('wallets.adjust') alert(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: WalletAlertDto) { return this.commerce.setWalletAlert(a, id, d); }
  @Get('usage-rates') @Can('wallets.read') rates() { return this.commerce.usageRates(); }
  @Put('usage-rates/:metric') @Can('wallets.adjust') @Sensitive() setRate(@Admin() a: AdminContext, @Param('metric') m: string, @Body() d: UsageRateDto) { return this.commerce.setUsageRate(a, m, d); }
  @Get('usage') @Can('usage.read') usage(@Query() q: ListQuery) { return this.commerce.usage(q); }

  // Affiliates
  @Get('affiliates') @Can('affiliates.read') affiliates(@Query() q: ListQuery) { return this.commerce.affiliates(q); }
  @Patch('affiliates/:id') @Can('affiliates.manage') updateAffiliate(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AffiliateUpdateDto) { return this.commerce.updateAffiliate(a, id, d); }
  @Get('commissions') @Can('affiliates.read') commissions(@Query() q: ListQuery) { return this.commerce.commissions(q); }
  @Post('commissions/:id/approve') @Can('affiliates.manage') approveCommission(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.commerce.decideCommission(a, id, true, d.reason); }
  @Post('commissions/:id/reverse') @Can('affiliates.manage') reverseCommission(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonDto) { return this.commerce.decideCommission(a, id, false, d.reason); }
  @Get('payouts') @Can('affiliates.read') payouts(@Query() q: ListQuery) { return this.commerce.payouts(q); }
  @Post('payouts/:id/decide') @Can('affiliates.manage') @Sensitive() payout(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: PayoutUpdateDto) { return this.commerce.decidePayout(a, id, d); }

  // Flags, integrations, messaging
  @Get('flags') @Can('flags.read') flags() { return this.commerce.flags(); }
  @Get('flags/:id/history') @Can('flags.read') flagHistory(@Param('id') id: string) { return this.commerce.flagHistory(id); }
  @Put('flags/:id') @Can('flags.manage') @Sensitive() setFlag(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: FlagDto) { return this.commerce.setFlag(a, id, d); }
  @Post('flags/:id/rollback') @Can('flags.manage') @Sensitive() rollback(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: RollbackDto) { return this.commerce.rollbackFlag(a, id, d.version, d.reason); }
  @Get('integrations') @Can('integrations.read') integrations() { return this.ops.integrations(); }
  @Get('integrations/managed') @Can('integrations.read') managedIntegrations() { return this.integrationsService.listManagedIntegrations(); }
  @Get('data-retention') @Can('settings.read') @ApiOperation({ summary: 'Retention mode, defaults, runs across workspaces, notification cleanup' }) retentionOverview() { return this.retention.platformOverview(); }
  @Put('data-retention/mode') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Switch data retention between report-only and apply' }) retentionMode(@Admin() a: AdminContext, @Body() d: RetentionModeDto) { return this.retention.setPlatformMode(a, d.mode, d.reason); }
  @Post('data-retention/runs/:id/retry-export') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Retry a failed retention export' }) retentionRetry(@Param('id') id: string) { return this.retention.retryExport(id); }
  @Get('integrations/storage/status') @Can('integrations.read') @ApiOperation({ summary: 'Where uploads go, whether local uploads are allowed, files still on local disk' }) storageStatus() { return this.integrationsService.getStorageStatus(); }
  @Get('integrations/audit/logs') @Can('integrations.read') integrationAuditLogs(@Query() q: IntegrationAuditQueryDto) { return this.integrationsService.listAuditLogs(q); }
  @Get('integrations/managed/:key') @Can('integrations.read') managedIntegrationDetail(@Param('key') key: string) { return this.integrationsService.getIntegrationDetail(key); }
  @Put('integrations/managed/:key') @Can('integrations.manage') @Sensitive() updateManagedIntegration(@Admin() a: AdminContext, @Param('key') key: string, @Body() d: UpdatePlatformIntegrationDto) {
    return this.integrationsService.updateIntegration(key, a, d);
  }
  @Patch('integrations/managed/:key/toggle') @Can('integrations.manage') @Sensitive() toggleManagedIntegration(@Admin() a: AdminContext, @Param('key') key: string, @Body() d: TogglePlatformIntegrationDto) {
    return this.integrationsService.toggleIntegration(key, d.enabled, a, d.reason, Boolean(d.force));
  }
  @Post('integrations/managed/:key/default-storage') @Can('integrations.manage') @Sensitive() setDefaultStorageProvider(@Admin() a: AdminContext, @Param('key') key: string, @Body() d: ReasonDto) {
    return this.integrationsService.setDefaultStorageProvider(key, a, d.reason);
  }
  @Post('integrations/managed/:key/test') @Can('integrations.manage') @Throttle({ default: { ttl: 60000, limit: 12 } }) testManagedIntegration(@Admin() a: AdminContext, @Param('key') key: string) {
    return this.integrationsService.testConnection(key, a);
  }
  @Get('messaging/:channel') @Can('integrations.read') messaging(@Param('channel') channel: string, @Query() q: ListQuery) {
    const c = channel.toUpperCase();
    if (c !== 'WHATSAPP' && c !== 'EMAIL') throw new BadRequestException('Unknown channel.');
    return this.ops.messaging(c, q);
  }

  // Announcements
  @Get('announcements') @Can('announcements.read') anns(@Query() q: ListQuery) { return this.announcements.list(q); }
  @Get('announcement-deliveries') @Can('announcements.read') annDeliveries(@Query() q: ListQuery) { return this.announcements.deliveries(q); }
  @Post('announcements') @Can('announcements.manage') createAnn(@Admin() a: AdminContext, @Body() d: AnnouncementDto) { return this.announcements.save(a, d); }
  @Put('announcements/:id') @Can('announcements.manage') updateAnn(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AnnouncementDto) { return this.announcements.save(a, d, id); }
  @Post('announcements/:id/send') @Can('announcements.manage') @Sensitive() sendAnn(@Admin() a: AdminContext, @Param('id') id: string) { return this.announcements.send(a, id); }
  @Post('announcements/:id/cancel') @Can('announcements.manage') cancelAnn(@Admin() a: AdminContext, @Param('id') id: string) { return this.announcements.cancel(a, id); }

  // Support
  @Get('tickets') @Can('support.read') tickets(@Query() q: ListQuery) { return this.support.list(q); }
  @Get('tickets/assignees') @Can('support.read') assignees() { return this.support.assignees(); }
  @Get('tickets/:id') @Can('support.read') ticket(@Param('id') id: string) { return this.support.get(id); }
  @Patch('tickets/:id') @Can('support.manage') updateTicket(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: TicketUpdateDto) { return this.support.update(a, id, d); }
  @Post('tickets/:id/messages') @Can('support.manage') reply(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: TicketReplyDto) { return this.support.reply(a, id, d); }
  @Get('support-access') @Can('support.access') myGrants(@Admin() a: AdminContext) { return this.support.myGrants(a); }
  @Post('support-access') @Can('support.access') @Sensitive() requestAccess(@Admin() a: AdminContext, @Body() d: SupportAccessDto) { return this.support.requestAccess(a, d); }
  @Get('support-access/:id/diagnostics') @Can('support.access') @Sensitive() diagnostics(@Admin() a: AdminContext, @Param('id') id: string) { return this.support.diagnostics(a, id); }

  // Team
  @Get('admins') @Can('admins.read') admins() { return this.team.list(); }
  @Post('admins') @Can('admins.manage') @Sensitive() addAdmin(@Admin() a: AdminContext, @Body() d: AdminDto) { return this.team.add(a, d); }
  @Patch('admins/:id') @Can('admins.manage') @Sensitive() updateAdmin(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AdminUpdateDto) { return this.team.update(a, id, d); }
  @Get('roles') @Can('admins.read') roles() { return this.team.roles(); }
  @Post('roles') @Can('admins.manage') @Sensitive() createRole(@Admin() a: AdminContext, @Body() d: PlatformRoleDto) { return this.team.saveRole(a, d); }
  @Put('roles/:id') @Can('admins.manage') @Sensitive() updateRole(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: PlatformRoleDto) { return this.team.saveRole(a, d, id); }

  // Audit, jobs, security, settings
  @Get('audit-logs') @Can('audit.read') audit(@Query() q: ListQuery) { return this.ops.auditLogs(q); }
  @Get('audit-logs/verify') @Can('audit.read') verifyAudit() { return this.ops.verifyAudit(); }
  @Get('jobs') @Can('jobs.read') jobs(@Query() q: ListQuery) { return this.ops.jobs(q); }
  @Post('jobs/:kind/:id/retry') @Can('jobs.manage') @Sensitive() retry(@Admin() a: AdminContext, @Param('kind') k: string, @Param('id') id: string, @Body() d: ReasonDto) { return this.ops.retryJob(a, k, id, d.reason); }
  @Get('security') @Can('security.read') security() { return this.ops.security(); }
  @Get('auth-logs') @Can('security.read') authLogs(@Query() q: AuthLogQueryDto) { return this.ops.authLogs(q); }
  @Get('auth-settings') @Can('settings.read') authSettings() { return this.ops.getAuthSettings(); }
  @Put('auth-settings') @Can('settings.manage') @Sensitive() setAuthSettings(@Admin() a: AdminContext, @Body() d: SettingsDto) { return this.ops.updateAuthSettings(a, d.values, d.reason); }
  @Get('settings') @Can('settings.read') settings() { return this.ops.getSettings(); }
  @Put('settings') @Can('settings.manage') @Sensitive() setSettings(@Admin() a: AdminContext, @Body() d: SettingsDto) { return this.ops.setSettings(a, d.values, d.reason, 'SETTINGS'); }
  @Put('maintenance') @Can('maintenance.manage') @Sensitive() setMaintenance(@Admin() a: AdminContext, @Body() d: SettingsDto) { return this.ops.setSettings(a, d.values, d.reason, 'MAINTENANCE'); }
  @Get('attendance/overview') @Can('settings.read') @ApiOperation({ summary: 'Attendance 3.0 platform availability, billing module, flags, rates, integrations, and telemetry' }) attendanceOverview() { return this.attendanceGov.overview(); }
  @Put('attendance/config') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Update global Attendance platform controls and ceilings' }) async updateAttendanceConfig(@Admin() a: AdminContext, @Body() d: UpdateAttendancePlatformDto) { await this.ops.updateAttendanceConfig(a, d); return this.attendanceGov.overview(); }
  @Get('attendance/workspaces') @Can('settings.read') @ApiOperation({ summary: 'List non-personal workspaces with Attendance health, limits, and overrides' }) attendanceWorkspaces(@Query() q: AttendanceWorkspacesQueryDto) { return this.attendanceGov.listWorkspaces(q); }
  @Get('attendance/workspaces/:workspaceId') @Can('settings.read') @ApiOperation({ summary: 'Get detailed Attendance governance and diagnostics for a workspace' }) attendanceWorkspaceDetail(@Param('workspaceId') id: string) { return this.attendanceGov.workspaceDetail(id); }
  @Put('attendance/workspaces/:workspaceId/governance') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Update per-workspace Attendance feature overrides, limits, and safety restrictions' }) updateAttendanceWorkspaceGovernance(@Admin() a: AdminContext, @Param('workspaceId') id: string, @Body() d: UpdateWorkspaceAttendanceGovernanceDto) { return this.attendanceGov.updateWorkspaceGovernance(a, id, d); }
  @Post('attendance/workspaces/:workspaceId/maintenance') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Run safe non-destructive Attendance maintenance or cache recovery for a workspace' }) runAttendanceWorkspaceMaintenance(@Admin() a: AdminContext, @Param('workspaceId') id: string, @Body() d: AttendanceWorkspaceMaintenanceDto) { return this.attendanceGov.runWorkspaceMaintenance(a, id, d); }
  @Get('attendance/audit-logs') @Can('audit.read') @ApiOperation({ summary: 'List Platform Audit Logs for Attendance governance changes' }) attendanceAuditLogs(@Query() q: AttendanceAuditQueryDto) { return this.attendanceGov.auditLogs(q); }
  @Post('attendance/cache/invalidate') @Can('settings.manage') @Sensitive() @ApiOperation({ summary: 'Invalidate global Attendance and entitlement caches' }) invalidateAttendanceCaches(@Admin() a: AdminContext, @Body() d: ReasonDto) { return this.attendanceGov.invalidateAllCaches(a, d.reason); }
}
