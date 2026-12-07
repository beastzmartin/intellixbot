import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { NotificationDeliveryService } from '../../notifications/services/notification-delivery.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ChannelPackService } from './channel-pack.service';

export class ResolveDeliveryDto {
  /** SENT: the provider did send it (commit any hold). NOT_SENT: it did not (release any hold). */
  @IsIn(['SENT', 'NOT_SENT'])
  outcome!: 'SENT' | 'NOT_SENT';
}

@ApiTags('Automations')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class ChannelPackController {
  constructor(
    private readonly channels: ChannelPackService,
    private readonly authz: AuthorizationService,
    private readonly moduleRef: ModuleRef,
  ) {}

  @Get('workspaces/:workspaceId/automations/adapter-matrix')
  @ApiOperation({
    summary:
      'Automation Studio channel / Calendar / AI adapter matrix; billing and pricing detail only with billing.view',
  })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  adapterMatrix(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
  ) {
    return this.channels.adapterMatrix(userId, workspaceId);
  }

  @Get('automation-runs/:runId/steps/:stepId/deliveries')
  @ApiOperation({
    summary: 'Delivery states of a "Send a message" step; cost fields only with billing.view',
  })
  @ApiParam({ name: 'runId', description: 'Automation run UUID' })
  @ApiParam({ name: 'stepId', description: 'Step run UUID' })
  stepDeliveries(
    @CurrentUser('id') userId: string,
    @Param('runId', ParseUUIDPipe) runId: string,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ) {
    return this.channels.stepDeliveries(userId, runId, stepId);
  }

  @Post('workspaces/:workspaceId/notification-deliveries/:deliveryId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Resolve a delivery whose provider outcome is unknown (timeout / interrupted worker): SENT commits its hold, NOT_SENT releases it',
  })
  @ApiParam({ name: 'workspaceId', description: 'Workspace UUID' })
  @ApiParam({ name: 'deliveryId', description: 'Notification delivery UUID' })
  async resolve(
    @CurrentUser('id') userId: string,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @Body() dto: ResolveDeliveryDto,
  ) {
    await this.authz.assertPermission(userId, PermissionKey.BILLING_MANAGE, { workspaceId });
    const delivery = this.moduleRef.get(NotificationDeliveryService, { strict: false });
    const res = await delivery.resolveUnknownOutcome(deliveryId, workspaceId, dto.outcome);
    if (!res)
      throw new NotFoundException({
        code: 'DELIVERY_NOT_FOUND',
        message: 'No such delivery in this workspace.',
      });
    return res;
  }
}
