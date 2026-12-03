import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RedactAiInternalsInterceptor } from '../core/redact-internals.interceptor';
import { AiBillingService } from './ai-billing.service';
import {
  BillingRequestDto,
  EntriesQueryDto,
  RequestLogQueryDto,
  UsageFilterDto,
} from './ai-control.dto';

class WorkspaceExportDto extends UsageFilterDto {
  @IsIn(['requests', 'members', 'features', 'credits'])
  dataset!: 'requests' | 'members' | 'features' | 'credits';
}

/**
 * AI Usage & Billing for a workspace: read-only for owners and admins (`ai.manage`) and people who may see
 * billing (`billing.view`). Only customer charges are shown — never provider costs, prices, markups, keys,
 * routing or prompts. The only writes are requests for more credits or a higher limit, decided by the platform.
 */
@ApiTags('AI Usage & Billing (workspace)')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@UseInterceptors(RedactAiInternalsInterceptor)
@Controller('workspaces/:workspaceId/ai/billing')
export class WorkspaceAiBillingController {
  constructor(private readonly billing: AiBillingService) {}

  @Get()
  @ApiOperation({
    summary:
      'Allowance, credits, limits and what is left, next reset, voice minutes, features and this month',
  })
  overview(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.billing.workspaceOverview(userId, ws);
  }

  @Get('usage')
  @ApiOperation({
    summary: 'Usage and charges by feature, member and day (filters: date, member, feature)',
  })
  usage(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: UsageFilterDto,
  ) {
    return this.billing.workspaceUsage(userId, ws, q);
  }

  @Get('activity')
  @ApiOperation({ summary: 'AI activity log of the workspace (no prompt or answer text)' })
  activity(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: RequestLogQueryDto,
  ) {
    return this.billing.workspaceActivity(userId, ws, q);
  }

  @Get('credits')
  @ApiOperation({ summary: 'Credit transactions: grants, usage charges, refunds, adjustments' })
  credits(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: EntriesQueryDto,
  ) {
    return this.billing.workspaceCredits(userId, ws, q);
  }

  @Get('invoices')
  @ApiOperation({ summary: 'AI invoices (download through Billing → invoice PDF)' })
  invoices(@CurrentUser('id') userId: string, @Param('workspaceId', ParseUUIDPipe) ws: string) {
    return this.billing.workspaceInvoices(userId, ws);
  }

  @Get('requests')
  async requests(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
  ) {
    await this.billing.access(userId, ws);
    return this.billing.listRequests({ workspaceId: ws });
  }

  @Post('requests')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({
    summary: 'Ask for more AI credits or a higher limit; a platform administrator decides',
  })
  createRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Body() dto: BillingRequestDto,
  ) {
    return this.billing.createRequest(userId, ws, dto);
  }

  @Post('requests/:id/cancel')
  cancelRequest(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billing.cancelRequest(userId, ws, id);
  }

  @Get('export')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'CSV of requests, members, features or credit transactions' })
  async export(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) ws: string,
    @Query() q: WorkspaceExportDto,
    @Res() res: Response,
  ) {
    const { dataset, ...f } = q;
    const csv = await this.billing.workspaceExport(userId, ws, f, dataset);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="ai-${dataset}.csv"`);
    res.send(csv);
  }
}
