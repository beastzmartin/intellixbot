import { BillingService } from '../billing/billing.service';
import { ADMIN_INTENTS, AdminIntent, BillingConsoleService } from '../platform/billing-console.service';
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { Admin, AdminContext, Can, PlatformController, Sensitive } from '../platform/platform-admin.guard';
import { BillingAnalyticsService } from './billing-analytics.service';
import { METHOD_TYPES, ManualPaymentsService, MethodType, ProofFile } from './manual-payments.service';
import { ModularAdminService } from './modular-admin.service';
import { ModularPortalService } from './modular-portal.service';
import { ModularCycle } from './pricing';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const CYCLES = ['MONTHLY', 'YEARLY'];
const CODE = /^[A-Za-z][A-Za-z0-9_]{1,39}$/;

// ----------------------------------------------------------------- Customer

class ModuleChoiceDto {
  @IsString() @Matches(CODE) code!: string;
  @IsInt() @Min(0) @Max(100000) seats!: number;
}
/** Unified checkout options (DEC-497). Amounts here are only compared with the server's; they never set a price. */
export class PaymentChoiceDto {
  @ApiPropertyOptional({ description: 'Pay what the eligible wallet balance covers; the server decides the amount.' }) @IsOptional() @IsBoolean() useWallet?: boolean;
  @ApiPropertyOptional({ description: 'Total shown to the customer; a different server total returns 409 QUOTE_CHANGED.' }) @IsOptional() @IsInt() @Min(0) expectedTotalMinor?: number;
  @ApiPropertyOptional({ description: 'Subscription version of the quote; a change returns 409 QUOTE_CHANGED.' }) @IsOptional() @IsInt() @Min(0) expectedSubscriptionVersion?: number;
}
class ModularChoiceDto extends PaymentChoiceDto {
  @IsIn(CYCLES) cycle!: ModularCycle;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ModuleChoiceDto) modules!: ModuleChoiceDto[];
  @IsOptional() @IsString() @MaxLength(30) coupon?: string;
}
class ModularCheckoutDto extends ModularChoiceDto {
  @IsIn(['MANUAL', 'ONLINE', 'WALLET']) provider!: 'MANUAL' | 'ONLINE' | 'WALLET';
}
class RenewDto extends PaymentChoiceDto {
  @IsIn(['MANUAL', 'ONLINE', 'WALLET']) provider!: 'MANUAL' | 'ONLINE' | 'WALLET';
}
class AllowanceQuoteDto extends PaymentChoiceDto {
  @IsIn(['WORKSPACE', 'MEMBER']) kind!: 'WORKSPACE' | 'MEMBER';
  @IsInt() @Min(1) @Max(1000) quantity!: number;
  @ApiPropertyOptional({ enum: ['ADD', 'RENEW'], description: 'ADD (default): more slots until the period ends. RENEW: the next month.' }) @IsOptional() @IsIn(['ADD', 'RENEW']) mode?: 'ADD' | 'RENEW';
}
class AllowanceCheckoutDto extends AllowanceQuoteDto {
  @IsIn(['MANUAL', 'ONLINE', 'WALLET']) provider!: 'MANUAL' | 'ONLINE' | 'WALLET';
}
class TrialModulesDto {
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) modules?: string[];
}
class ScheduleDto {
  @IsOptional() @IsIn(CYCLES) cycle?: ModularCycle;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => ModuleChoiceDto) modules?: ModuleChoiceDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) remove?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) keep?: string[];
}
class SeatAssignDto {
  @IsString() @Matches(CODE) module!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) userIds!: string[];
  @IsBoolean() assign!: boolean;
}
class SubmissionDto {
  @IsUUID() methodId!: string;
  @IsString() @trim() @Length(6, 80) reference!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10_000_000_000) amountMinor!: number;
  @IsDateString() paidAt!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

type Upload = { buffer: Buffer; mimetype: string; originalname: string; size: number } | undefined;
const file = (f: Upload): ProofFile | undefined => (f ? { buffer: f.buffer, mimetype: f.mimetype, originalname: f.originalname, size: f.size } : undefined);
const send = (res: Response, f: { buffer: Buffer; mimeType?: string; name?: string }, inline = false) => {
  applySafeDownloadHeaders(res, {
    mimeType: f.mimeType || 'application/pdf',
    fileName: f.name || 'file',
    buffer: f.buffer,
    inlineRequested: inline,
  });
  res.send(f.buffer);
};

@ApiTags('Billing & Subscription')
@Controller('workspaces/:workspaceId/billing/modular')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ModularBillingController {
  constructor(private readonly portal: ModularPortalService) {}

  @Get() @ApiOperation({ summary: 'Modules, seats, trial, orders, invoices, receipts and payment methods' })
  overview(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.overview(u, w); }

  @Post('quote') @HttpCode(200) @ApiOperation({ summary: 'Price a module purchase or upgrade (prorated when a period is running)' })
  quote(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: ModularChoiceDto) { return this.portal.quote(u, w, d); }

  @Post('checkout') @Throttle({ default: { ttl: 60000, limit: 20 } }) @ApiOperation({ summary: 'Place an order; manual orders issue an open invoice' })
  checkout(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: ModularCheckoutDto, @Headers('idempotency-key') k?: string) { return this.portal.checkout(u, w, d, k); }

  @Post('renewal/quote') @HttpCode(200) renewalQuote(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.renewalQuote(u, w); }
  @Post('renewal') @Throttle({ default: { ttl: 60000, limit: 10 } }) renew(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: RenewDto, @Headers('idempotency-key') k?: string) { return this.portal.renew(u, w, d.provider, k, d); }
  @Post('trial') trial(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: TrialModulesDto) { return this.portal.trial(u, w, d.modules); }
  @Post('schedule') schedule(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: ScheduleDto) { return this.portal.schedule(u, w, d); }

  @Get('allowances') @ApiOperation({ summary: 'Free and bought workspaces (for you) and member slots (for this workspace)' })
  allowances(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.allowances(u, w); }
  @Post('allowances/quote') @HttpCode(200) @ApiOperation({ summary: 'Price extra workspaces or member slots (billed monthly per slot)' })
  allowanceQuote(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: AllowanceQuoteDto) { return this.portal.allowanceQuote(u, w, d); }
  @Post('allowances/checkout') @Throttle({ default: { ttl: 60000, limit: 20 } }) @ApiOperation({ summary: 'Order extra workspaces or member slots; granted once the payment is confirmed' })
  allowanceCheckout(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: AllowanceCheckoutDto, @Headers('idempotency-key') k?: string) { return this.portal.allowanceCheckout(u, w, d, k); }

  @Get('seats') seats(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.seats(u, w); }
  @Post('seats') @HttpCode(200) assign(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: SeatAssignDto) { return this.portal.assign(u, w, d.module, d.userIds, d.assign); }

  @Post('orders/:paymentId/cancel') @HttpCode(200) cancelOrder(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('paymentId') p: string) { return this.portal.cancelOrder(u, w, p); }

  @Post('orders/:paymentId/submissions')
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @UseInterceptors(FileInterceptor('proof', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Submit a UTR / reference, amount and proof for a manual order' })
  submit(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('paymentId') p: string, @Body() d: SubmissionDto, @UploadedFile() f?: Upload) {
    return this.portal.submit(u, w, p, d, file(f));
  }

  @Get('submissions/:id/proof')
  async proof(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('id') id: string, @Res() res: Response) { send(res, await this.portal.proof(u, w, id), true); }

  @Get('methods/:id/qr')
  async qr(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('id') id: string, @Res() res: Response) { send(res, await this.portal.qr(u, w, id), true); }

  @Get('receipts/:id/pdf')
  async receipt(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('id') id: string, @Res() res: Response) {
    const f = await this.portal.receiptPdf(u, w, id);
    send(res, { buffer: f.buffer, name: f.name });
  }
}

// -------------------------------------------------------------------- Admin

class ReasonOnly {
  @IsString() @trim() @Length(3, 500) reason!: string;
}
class AdminIntentDto extends ReasonOnly {
  @IsIn([...ADMIN_INTENTS]) intent!: AdminIntent;
  @IsOptional() @IsString() @Matches(CODE) moduleCode?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100000) seats?: number;
  @ApiPropertyOptional({ description: 'ISO date; null = open-ended. For removals: when it takes effect.' }) @IsOptional() @ValidateIf((_o: unknown, v: unknown) => v !== null) @IsString() endsAt?: string | null;
  @IsOptional() @IsString() @MaxLength(60) planCode?: string;
  @IsOptional() @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY']) cycle?: 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  @IsOptional() @IsIn(['COMPLIMENTARY', 'TRIAL', 'PENDING_PAYMENT', 'ACTIVE']) status?: 'COMPLIMENTARY' | 'TRIAL' | 'PENDING_PAYMENT' | 'ACTIVE';
}
class EngineDto extends ReasonOnly {
  @IsIn(['UNIFIED', 'LEGACY']) engine!: 'UNIFIED' | 'LEGACY';
}
class ModuleDto extends ReasonOnly {
  @IsOptional() @IsString() @Matches(CODE) code?: string;
  @IsString() @trim() @Length(2, 80) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @IsString({ each: true }) entitlementKeys!: string[];
  @IsString() @Matches(/^[A-Za-z]{3}$/) currency!: string;
  @IsInt() @Min(0) @Max(1_000_000_000) baseMonthlyMinor!: number;
  @IsInt() @Min(0) @Max(1_000_000_000) baseYearlyMinor!: number;
  @IsInt() @Min(0) @Max(100_000_000) seatMonthlyMinor!: number;
  @IsInt() @Min(0) @Max(100_000_000) seatYearlyMinor!: number;
  @IsInt() @Min(0) @Max(10000) discountBps!: number;
  @IsInt() @Min(0) @Max(100000) minSeats!: number;
  @IsInt() @Min(0) @Max(100000) includedSeats!: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) maxSeats?: number | null;
  @IsBoolean() trialEligible!: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}
class StatusDto extends ReasonOnly {
  @IsIn(['DRAFT', 'PUBLISHED', 'ARCHIVED']) status!: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
}
class BundleDto extends ReasonOnly {
  @IsOptional() @IsString() @Matches(CODE) code?: string;
  @IsString() @trim() @Length(2, 80) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsArray() @ArrayMinSize(2) @ArrayMaxSize(20) @IsString({ each: true }) moduleCodes!: string[];
  @IsInt() @Min(1) @Max(10000) discountBps!: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}
class MethodDto extends ReasonOnly {
  @IsIn(METHOD_TYPES as unknown as string[]) type!: MethodType;
  @IsString() @trim() @Length(2, 80) label!: string;
  @IsOptional() @IsString() @MaxLength(1000) instructions?: string;
  @IsOptional() @IsObject() details?: Record<string, string>;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{3}$/) currency?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(10000) sortOrder?: number;
}
class QrDto extends ReasonOnly {}
class SettingsDto extends ReasonOnly {
  @IsOptional() @IsInt() @Min(0) @Max(365) trialDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) trialMemberLimit?: number;
  @IsOptional() @IsArray() @IsString({ each: true }) trialExcludedFeatures?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) coreKeys?: string[];
  @IsOptional() @IsInt() @Min(0) @Max(90) graceDays?: number;
  @IsOptional() @IsIn(['READ_ONLY', 'BLOCKED']) expiredAccess?: 'READ_ONLY' | 'BLOCKED';
  @IsOptional() @IsBoolean() trialEnabled?: boolean;
  @IsOptional() @IsBoolean() manualEnabled?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(60) orderValidityDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(60) renewalNoticeDays?: number;
  @IsOptional() @IsArray() @ArrayMinSize(1) @IsString({ each: true }) currencies?: string[];
  @IsOptional() @IsIn(['NONE', 'GST', 'FLAT']) taxMode?: 'NONE' | 'GST' | 'FLAT';
  @IsOptional() @IsInt() @Min(0) @Max(10000) taxRateBps?: number;
  @IsOptional() @IsString() @MaxLength(200) sellerName?: string;
  @IsOptional() @IsString() @MaxLength(500) sellerAddress?: string;
  @IsOptional() @IsString() @MaxLength(30) sellerTaxId?: string;
  @IsOptional() @IsString() @MaxLength(4) sellerStateCode?: string;
  @IsOptional() @IsString() @Matches(/^[A-Za-z]{2}$/) sellerCountry?: string;
  @IsOptional() @IsString() @MaxLength(12) sacCode?: string;
  @IsOptional() @IsString() @Matches(/^[A-Z0-9]{2,8}$/) invoicePrefix?: string;
  @IsOptional() @IsString() @Matches(/^[A-Z0-9]{2,8}$/) receiptPrefix?: string;
  @ApiPropertyOptional({ nullable: true, description: 'Free business workspaces per owner; null = no rule' }) @IsOptional() @IsInt() @Min(0) @Max(10000) freeWorkspaces?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) workspacePriceMinor?: number;
  @ApiPropertyOptional({ nullable: true, description: 'Free members per business workspace; null = no rule' }) @IsOptional() @IsInt() @Min(1) @Max(100000) freeMembers?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000) memberPriceMinor?: number;
}
class QueueQuery {
  @IsOptional() @IsIn(['SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @IsOptional() @IsString() @MaxLength(80) search?: string;
}
class DecideDto extends ReasonOnly {
  @IsIn(['APPROVE', 'REJECT', 'CORRECTION']) decision!: 'APPROVE' | 'REJECT' | 'CORRECTION';
}
class CompModuleDto {
  @IsString() @Matches(CODE) code!: string;
  @IsInt() @Min(1) @Max(100000) seats!: number;
}
class ComplimentaryDto extends ReasonOnly {
  @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => CompModuleDto) modules!: CompModuleDto[];
  @IsDateString() endsAt!: string;
}
class AllowanceGrantDto extends ReasonOnly {
  @IsIn(['WORKSPACE', 'MEMBER']) kind!: 'WORKSPACE' | 'MEMBER';
  @ApiPropertyOptional({ description: 'Owner user id (kind WORKSPACE)' }) @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @ApiPropertyOptional({ description: 'Workspace id (kind MEMBER)' }) @IsOptional() @IsString() @MaxLength(64) workspaceId?: string;
  @ApiPropertyOptional({ description: 'Positive adds slots, negative removes them' }) @IsInt() @Min(-10000) @Max(10000) quantity!: number;
}
class AllowanceQuery {
  @IsOptional() @IsString() @MaxLength(64) userId?: string;
  @IsOptional() @IsString() @MaxLength(64) workspaceId?: string;
}
class ExtendDto extends ReasonOnly {
  @IsInt() @Min(1) @Max(366) days!: number;
}
class PricingDto extends ReasonOnly {
  @IsString() @Matches(CODE) module!: string;
  @IsOptional() @IsObject() terms?: Record<string, number> | null;
}
class SeatsAdminDto extends ReasonOnly {
  @IsString() @Matches(CODE) module!: string;
  @IsInt() @Min(1) @Max(1000000) seats!: number;
}

@ApiTags('Platform Administration')
@PlatformController()
@Controller('platform/billing')
export class PlatformBillingController {
  constructor(
    private readonly admin: ModularAdminService,
    private readonly manual: ManualPaymentsService,
    private readonly analytics: BillingAnalyticsService,
    private readonly billing: BillingService,
    private readonly console: BillingConsoleService,
  ) {}

  // ---- Billing Console (Master Prompt 02 §18–21)
  @Get('overview') @Can('analytics.read') @ApiOperation({ summary: 'Billing overview: each metric with its definition, from authoritative records' })
  overview() { return this.console.overview(); }

  @Get('workspaces/:id/commerce') @Can('subscriptions.read') @ApiOperation({ summary: 'Base plan, module sources, wallet buckets and holds, pending orders, AI balance, invoices and entitlement history of one workspace' })
  commerce(@Param('id') id: string) { return this.console.workspaceCommerce(id); }

  @Post('workspaces/:id/intents') @HttpCode(200) @Can('subscriptions.manage') @Sensitive() @ApiOperation({ summary: 'Grant/remove modules, seats or a base plan through the composition engine (no payment, no revenue)' })
  intent(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: AdminIntentDto, @Headers('idempotency-key') key: string) { return this.console.applyIntent(a, id, d, key); }

  @Post('workspaces/:id/engine') @HttpCode(200) @Can('subscriptions.manage') @Sensitive() @ApiOperation({ summary: 'Switch one workspace to the unified engine (after parity) or roll it back' })
  engine(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: EngineDto) { return this.console.setEngine(a, id, d.engine, d.reason); }

  @Get('migration-runs') @Can('payments.read') runs() { return this.console.migrationRuns(); }
  @Get('migration-runs/:id') @Can('payments.read') run(@Param('id') id: string) { return this.console.runExceptions(id); }
  @Post('validate') @HttpCode(200) @Can('payments.manage') @Sensitive() @ApiOperation({ summary: 'Run the read-only reconciliation (entitlements, wallets, holds, AI, orders)' })
  validate(@Admin() a: AdminContext, @Body() d: ReasonOnly) { return this.console.validate(a, d.reason); }
  @Get('wallet-reconciliation') @Can('wallets.read') walletRecon() { return this.console.walletReconciliation(); }

  @Get('reconciliation') @Can('payments.read') @ApiOperation({ summary: 'Orders paid externally whose wallet part could not be settled (nothing was granted)' })
  reconciliation() { return this.billing.reconciliationQueue(); }

  @Post('orders/:id/retry-fulfilment') @HttpCode(200) @Can('payments.manage') @Sensitive() @ApiOperation({ summary: 'Retry fulfilling a paid order after the wallet shortfall was resolved; never charges twice' })
  retryFulfilment(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ReasonOnly) { return this.billing.retryFulfilment(a, id, d.reason); }

  @Get('analytics') @Can('analytics.read') @ApiOperation({ summary: 'MRR, ARR, seats, outstanding, trial conversion, churn, revenue' })
  stats() { return this.analytics.overview(); }

  @Get('modules') @Can('plans.read') modules() { return this.admin.modules(); }
  @Post('modules') @Can('plans.manage') createModule(@Admin() a: AdminContext, @Body() d: ModuleDto) { return this.admin.saveModule(a, d, d.reason); }
  @Put('modules/:id') @Can('plans.manage') @Sensitive() updateModule(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ModuleDto) { return this.admin.saveModule(a, d, d.reason, id); }
  @Post('modules/:id/status') @Can('plans.manage') @Sensitive() moduleStatus(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: StatusDto) { return this.admin.setModuleStatus(a, id, d.status, d.reason); }

  @Get('bundles') @Can('plans.read') bundles() { return this.admin.bundles(); }
  @Post('bundles') @Can('plans.manage') createBundle(@Admin() a: AdminContext, @Body() d: BundleDto) { return this.admin.saveBundle(a, d, d.reason); }
  @Put('bundles/:id') @Can('plans.manage') updateBundle(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: BundleDto) { return this.admin.saveBundle(a, d, d.reason, id); }
  @Post('bundles/:id/status') @Can('plans.manage') bundleStatus(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: StatusDto) { return this.admin.setBundleStatus(a, id, d.status, d.reason); }

  @Get('settings') @Can('settings.read') settings() { return this.admin.billingSettings(); }
  @Put('settings') @Can('settings.manage') @Sensitive() saveSettings(@Admin() a: AdminContext, @Body() d: SettingsDto) { const { reason, ...rest } = d; return this.admin.saveSettings(a, rest, reason); }

  @Get('methods') @Can('payments.read') async methods() { return (await this.manual.listMethods()).map((m) => this.manual.methodView(m)); }
  @Post('methods') @Can('payments.manage') @Sensitive() createMethod(@Admin() a: AdminContext, @Body() d: MethodDto) { return this.manual.saveMethod(a, d, d.reason); }
  @Put('methods/:id') @Can('payments.manage') @Sensitive() updateMethod(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: MethodDto) { return this.manual.saveMethod(a, d, d.reason, id); }
  @Post('methods/:id/qr') @Can('payments.manage') @Sensitive() @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } })) @ApiConsumes('multipart/form-data')
  uploadQr(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: QrDto, @UploadedFile() f?: Upload) { return this.manual.uploadQr(a, id, file(f), d.reason); }
  @Get('methods/:id/qr') @Can('payments.read') async qr(@Param('id') id: string, @Res() res: Response) { send(res, await this.manual.qrImage(id), true); }

  @Get('verifications') @Can('payments.read') queue(@Query() q: QueueQuery) { return this.manual.queue(q); }
  @Get('verifications/:id') @Can('payments.read') detail(@Param('id') id: string) { return this.manual.detail(id); }
  @Get('verifications/:id/proof') @Can('payments.read') async proof(@Param('id') id: string, @Res() res: Response) { send(res, await this.manual.proof(id), true); }
  @Post('verifications/:id/decide') @HttpCode(200) @Can('payments.manage') @Sensitive()
  decide(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: DecideDto) {
    return d.decision === 'APPROVE' ? this.manual.approve(a, id, d.reason) : this.manual.decline(a, id, d.decision, d.reason);
  }

  @Get('allowances') @Can('subscriptions.read') @ApiOperation({ summary: 'Allowance of one owner (userId) or one workspace (workspaceId), with grant history' })
  allowances(@Query() q: AllowanceQuery) { return this.admin.allowances(q.userId, q.workspaceId); }
  @Post('allowances') @Can('subscriptions.manage') @Sensitive() @ApiOperation({ summary: 'Grant or remove extra workspaces (owner) or member slots (workspace)' })
  grantAllowance(@Admin() a: AdminContext, @Body() d: AllowanceGrantDto) { return this.admin.grantAllowance(a, d); }
  @Get('workspaces/:id') @Can('subscriptions.read') workspace(@Param('id') id: string) { return this.admin.workspace(id); }
  @Post('workspaces/:id/complimentary') @Can('subscriptions.manage') @Sensitive() complimentary(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ComplimentaryDto) { return this.admin.grantComplimentary(a, id, d); }
  @Post('workspaces/:id/extend') @Can('subscriptions.manage') @Sensitive() extend(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: ExtendDto) { return this.admin.extend(a, id, d.days, d.reason); }
  @Put('workspaces/:id/pricing') @Can('subscriptions.manage') @Sensitive() pricing(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: PricingDto) { return this.admin.customPricing(a, id, d.module, d.terms ?? null, d.reason); }
  @Put('workspaces/:id/seats') @Can('subscriptions.manage') @Sensitive() seats(@Admin() a: AdminContext, @Param('id') id: string, @Body() d: SeatsAdminDto) { return this.admin.setSeats(a, id, d.module, d.seats, d.reason); }
}
