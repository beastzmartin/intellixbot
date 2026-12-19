import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { PaymentChoiceDto } from '../modular/modular.controllers';
import type { User } from '@prisma/client';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { AffiliatesService } from '../billing/affiliates.service';
import { BillingService } from '../billing/billing.service';
import { AnnouncementsService } from '../platform/announcements.service';
import { CustomerDto, TicketReplyDto } from '../platform/platform.dto';
import { SupportService } from '../platform/support.service';
import { PortalService } from './portal.service';
import { WALLET_ALERT_CHANNELS, WALLET_ALERT_RECIPIENT_MODES, WalletAlertService } from './wallet-alert.service';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
type Cycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

class PlanChoiceDto extends PaymentChoiceDto {
  @ApiPropertyOptional({ enum: ['ONLINE', 'WALLET'] }) @IsOptional() @IsIn(['ONLINE', 'WALLET']) provider?: 'ONLINE' | 'WALLET';
  @IsUUID() planId!: string;
  @IsIn(['MONTHLY', 'QUARTERLY', 'YEARLY']) cycle!: Cycle;
  @IsOptional() @IsInt() @Min(0) @Max(100000) seats?: number;
  @IsOptional() @IsString() @MaxLength(30) coupon?: string;
}
class SeatsDto extends PaymentChoiceDto {
  @ApiPropertyOptional({ enum: ['ONLINE', 'WALLET'] }) @IsOptional() @IsIn(['ONLINE', 'WALLET']) provider?: 'ONLINE' | 'WALLET';
  @IsInt() @Min(1) @Max(100000) seats!: number;
}
class KeepSeatsDto {
  @IsInt() @Min(0) @Max(100000) seats!: number;
}
class RechargeDto {
  @IsInt() @Min(100) @Max(100_000_000) amountMinor!: number;
}
class TrialDto {
  @IsUUID() planId!: string;
  @IsOptional() @IsString() @MaxLength(30) coupon?: string;
}
class CancelDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}
class OpenTicketDto {
  @IsIn(['TECHNICAL', 'BILLING', 'FEATURE_REQUEST', 'ACCOUNT_ACCESS', 'INTEGRATION', 'GENERAL']) category!: string;
  @IsString() @trim() @Length(3, 150) subject!: string;
  @IsString() @trim() @Length(5, 5000) body!: string;
  @IsOptional() @IsUUID() workspaceId?: string;
}
class DecisionDto {
  @IsIn(['APPROVE', 'DENY', 'REVOKE']) decision!: 'APPROVE' | 'DENY' | 'REVOKE';
}
class ReferralDto {
  @IsString() @Length(4, 20) code!: string;
}
class ConsentDto {
  @IsIn(['PROMOTION', 'ANNOUNCEMENT']) category!: string;
  @IsIn(['EMAIL', 'WHATSAPP']) channel!: string;
  @IsIn(['ON', 'OFF']) state!: string;
}
class SpendControlDto {
  @IsOptional() @IsBoolean() paused?: boolean;
  @IsOptional() @IsString() @MaxLength(300) pausedReason?: string | null;
  @IsOptional() @IsInt() @Min(0) monthlyBudgetMinor?: number | null;
}

class WalletAlertDto {
  /** Minor units (paise/cents). null turns the alert off. */
  @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) @Max(1_000_000_000) thresholdMinor?: number | null;
  @IsOptional() @IsIn([...WALLET_ALERT_RECIPIENT_MODES]) recipientMode?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(25) @IsUUID('all', { each: true }) recipientUserIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn([...WALLET_ALERT_CHANNELS], { each: true }) channels?: string[];
}

@ApiTags('Billing & Subscription')
@Controller('workspaces/:workspaceId/billing')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class BillingController {
  constructor(private readonly portal: PortalService, private readonly walletAlerts: WalletAlertService) {}

  @Get('personal')
  @ApiOperation({ summary: 'Personal workspace plan, usage limits, workspace quota and preferences (owner only)' })
  personalOverview(@CurrentUser('id') u: string, @Param('workspaceId') w: string) {
    return this.portal.personalOverview(u, w);
  }
  @Put('personal/consents')
  @ApiOperation({ summary: 'Update notification consent preferences from personal workspace billing' })
  setPersonalConsent(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: ConsentDto) {
    return this.portal.updatePersonalConsent(u, w, d);
  }
  @Get('wallet/alert') @ApiOperation({ summary: 'Low-balance alert for the workspace wallet (compared with the total balance)' })
  walletAlert(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.walletAlerts.get(u, w); }
  @Put('wallet/alert') @ApiOperation({ summary: 'Set, change or turn off the low-balance alert (billing.manage)' })
  setWalletAlert(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: WalletAlertDto) { return this.walletAlerts.update(u, w, d); }

  @Get() @ApiOperation({ summary: 'Plan, usage, wallet, and billing overview' })
  overview(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.overview(u, w); }
  @Post('quote') @HttpCode(200) quote(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: PlanChoiceDto) { return this.portal.quote(u, w, d); }
  @Post('checkout') @Throttle({ default: { ttl: 60000, limit: 20 } })
  checkout(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: PlanChoiceDto, @Headers('idempotency-key') k?: string) { return this.portal.checkout(u, w, d, k); }
  @Post('seats/quote') @HttpCode(200) seatQuote(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: SeatsDto) { return this.portal.seatQuote(u, w, d.seats); }
  @Post('seats/checkout') seatCheckout(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: SeatsDto, @Headers('idempotency-key') k?: string) { return this.portal.seatCheckout(u, w, d.seats, k, d); }
  @Post('seats/reduce') reduce(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: KeepSeatsDto) { return this.portal.reduceSeats(u, w, d.seats); }
  @Post('wallet/checkout') recharge(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: RechargeDto, @Headers('idempotency-key') k?: string) { return this.portal.recharge(u, w, d.amountMinor, k); }
  @Post('change') change(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: PlanChoiceDto) { return this.portal.change(u, w, d); }
  @Post('trial') trial(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: TrialDto) { return this.portal.trial(u, w, d.planId, d.coupon); }
  @Post('cancel') cancel(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: CancelDto) { return this.portal.cancel(u, w, d.reason); }
  @Post('resume') resume(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.cancel(u, w, undefined, true); }
  @Patch('details') details(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: CustomerDto) { return this.portal.updateDetails(u, w, d); }
  @Get('payments/:paymentId') payment(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('paymentId') p: string) { return this.portal.payment(u, w, p); }
  @Get('wallet') wallet(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Query('page') page?: string) { return this.portal.ledger(u, w, Number(page) || 1); }
  @Get('spend-controls') @ApiOperation({ summary: 'Central wallet spend controls & live summaries (AUTOMATION & NOTIFICATION)' })
  spendControls(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.spendControls(u, w); }
  @Get('spend-controls/:scope') @ApiOperation({ summary: 'Get spend control & summary for a wallet scope' })
  spendControl(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('scope') s: string) { return this.portal.getSpendControl(u, w, s); }
  @Put('spend-controls/:scope') @ApiOperation({ summary: 'Pause or set monthly budget cap for a wallet scope' })
  setSpendControl(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('scope') s: string, @Body() d: SpendControlDto) { return this.portal.updateSpendControl(u, w, s, d); }
  @Get('notification-spend') @ApiOperation({ summary: 'Notification channel central wallet spending summary' })
  notificationSpend(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.portal.getSpendControl(u, w, 'NOTIFICATION'); }
  @Put('notification-spend') @ApiOperation({ summary: 'Pause or set monthly budget cap for platform notification channels' })
  setNotificationSpend(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Body() d: SpendControlDto) { return this.portal.updateSpendControl(u, w, 'NOTIFICATION', d); }
  @Get('invoices/:invoiceId/pdf')
  async pdf(@CurrentUser('id') u: string, @Param('workspaceId') w: string, @Param('invoiceId') id: string, @Res() res: Response) {
    const f = await this.portal.invoicePdf(u, w, id);
    applySafeDownloadHeaders(res, {
      mimeType: 'application/pdf',
      fileName: f.name,
      buffer: f.buffer,
      inlineRequested: false,
    });
    res.send(f.buffer);
  }
}

@ApiTags('Support')
@Controller('support')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class SupportController {
  constructor(private readonly support: SupportService) {}
  @Get('tickets') mine(@CurrentUser('id') u: string) { return this.support.mine(u); }
  @Get('tickets/:id') one(@CurrentUser('id') u: string, @Param('id') id: string) { return this.support.mineOne(u, id); }
  @Post('tickets') @Throttle({ default: { ttl: 60000, limit: 10 } }) open(@CurrentUser('id') u: string, @Body() d: OpenTicketDto) { return this.support.open(u, d); }
  @Post('tickets/:id/messages') reply(@CurrentUser('id') u: string, @Param('id') id: string, @Body() d: TicketReplyDto) { return this.support.customerReply(u, id, d.body); }
}

@ApiTags('Support')
@Controller('workspaces/:workspaceId/support/access')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class SupportAccessController {
  constructor(private readonly support: SupportService) {}
  @Get() list(@CurrentUser('id') u: string, @Param('workspaceId') w: string) { return this.support.workspaceGrants(u, w); }
  @Post(':grantId') decide(@CurrentUser() u: User, @Param('workspaceId') w: string, @Param('grantId') g: string, @Body() d: DecisionDto) { return this.support.decide(u, w, g, d.decision); }
}

@ApiTags('Affiliates')
@Controller('affiliate')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AffiliateController {
  constructor(private readonly affiliates: AffiliatesService) {}
  @Get() mine(@CurrentUser('id') u: string) { return this.affiliates.mine(u); }
  @Post('register') register(@CurrentUser('id') u: string) { return this.affiliates.register(u); }
  @Post('attribute') @HttpCode(200) attribute(@CurrentUser() u: User, @Body() d: ReferralDto) { return this.affiliates.attribute(u, d.code); }
  @Post('payouts') payout(@CurrentUser('id') u: string) { return this.affiliates.requestPayout(u); }
}

@ApiTags('Announcements')
@Controller('me/announcements')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class AnnouncementsController {
  constructor(
    private readonly announcements: AnnouncementsService,
    private readonly portal: PortalService,
  ) {}
  @Get() active(@CurrentUser('id') u: string) { return this.announcements.active(u); }
  @Get('preferences') prefs(@CurrentUser('id') u: string) { return this.portal.consents(u); }
  @Post('preferences') setPref(@CurrentUser('id') u: string, @Body() d: ConsentDto) { return this.portal.setConsent(u, d.category, d.channel, d.state === 'ON'); }
  @Post(':id/dismiss') @HttpCode(200) dismiss(@CurrentUser('id') u: string, @Param('id') id: string) { return this.announcements.dismiss(u, id); }
}

@ApiTags('Public')
@Controller('public')
export class PublicController {
  constructor(private readonly portal: PortalService) {}
  @Get('site') @ApiOperation({ summary: 'Public branding, contact details, and platform notices' }) site() { return this.portal.site(); }
  @Get('plans') @ApiOperation({ summary: 'Published plans with prices and features' }) plans() { return this.portal.publicPlans(); }
}

@ApiTags('Public')
@Controller('payments/webhooks')
export class PaymentWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Post('razorpay') @HttpCode(200) @SkipThrottle() @ApiExcludeEndpoint()
  razorpay(@Req() req: Request & { rawBody?: Buffer }, @Headers() h: Record<string, string>) { return this.billing.webhook('RAZORPAY', req.rawBody, h); }
  @Post('stripe') @HttpCode(200) @SkipThrottle() @ApiExcludeEndpoint()
  stripe(@Req() req: Request & { rawBody?: Buffer }, @Headers() h: Record<string, string>) { return this.billing.webhook('STRIPE', req.rawBody, h); }
}
