import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { NotificationsService } from '../services/notifications.service';
import { NotificationDeviceService } from '../services/notification-device.service';
import { NotificationPolicyService } from '../services/notification-policy.service';
import {
  NotificationQueryDto,
  SnoozeNotificationDto,
  UpdateNotificationPreferencesDto,
  UpdateQuietHoursDto,
  RegisterPushSubscriptionDto,
  RegisterDeviceTokenDto,
  UpdateConsentDto,
} from '../dto/notification.dto';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller()
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly deviceService: NotificationDeviceService,
    private readonly policyService: NotificationPolicyService,
  ) {}

  @Get('notifications')
  @ApiOperation({ summary: 'List notifications for the authenticated user' })
  async getNotifications(
    @CurrentUser('id') userId: string,
    @Query() query: NotificationQueryDto,
  ) {
    return this.notificationsService.getNotifications(userId, query);
  }

  @Get('notifications/unread-count')
  @ApiOperation({ summary: 'Get unread notification badge count' })
  async getUnreadCount(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.getUnreadCount(userId, workspaceId);
  }

  @Get('notifications/unread-by-workspace')
  @ApiOperation({ summary: 'Get unread notification counts segmented by workspace' })
  async getUnreadByWorkspace(@CurrentUser('id') userId: string) {
    return this.notificationsService.getUnreadCountsByWorkspace(userId);
  }

  @Post('notifications/:id/read')
  @ApiOperation({ summary: 'Mark single notification as read' })
  async markAsRead(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.markAsRead(userId, id);
  }

  @Post('notifications/:id/unread')
  @ApiOperation({ summary: 'Mark single notification as unread' })
  async markAsUnread(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.markAsUnread(userId, id);
  }

  @Post('notifications/read-all')
  @ApiOperation({ summary: 'Mark all unread notifications as read' })
  async markAllAsRead(
    @CurrentUser('id') userId: string,
    @Body('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.markAllAsRead(userId, workspaceId);
  }

  @Post('notifications/:id/archive')
  @ApiOperation({ summary: 'Archive a notification' })
  async archiveNotification(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.archiveNotification(userId, id);
  }

  @Post('notifications/:id/restore')
  @ApiOperation({ summary: 'Restore an archived notification' })
  async restoreNotification(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.restoreNotification(userId, id);
  }

  @Post('notifications/:id/snooze')
  @ApiOperation({ summary: 'Snooze notification until target timestamp' })
  async snoozeNotification(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SnoozeNotificationDto,
  ) {
    return this.notificationsService.snoozeNotification(userId, id, dto);
  }

  @Delete('notifications/:id/snooze')
  @ApiOperation({ summary: 'Cancel notification snooze' })
  async cancelSnooze(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.cancelSnooze(userId, id);
  }

  @Get('notifications/preferences')
  @ApiOperation({ summary: 'Get personal notification preferences matrix and effective policy locks' })
  async getPreferences(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.getPreferences(userId, workspaceId);
  }

  @Patch('notifications/preferences')
  @ApiOperation({ summary: 'Update personal notification preferences within platform and workspace bounds' })
  async updatePreferences(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.notificationsService.updatePreferences(userId, dto);
  }

  @Get('notifications/quiet-hours')
  @ApiOperation({ summary: 'Get interruption quiet hours and DND settings' })
  async getQuietHours(@CurrentUser('id') userId: string) {
    return this.notificationsService.getQuietHours(userId);
  }

  @Patch('notifications/quiet-hours')
  @ApiOperation({ summary: 'Update interruption quiet hours and DND settings' })
  async updateQuietHours(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateQuietHoursDto,
  ) {
    return this.notificationsService.updateQuietHours(userId, dto);
  }

  @Get('notifications/consents')
  @ApiOperation({ summary: 'List user channel consent records (WhatsApp, Email, Push)' })
  async listConsents(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.listConsents(userId, workspaceId);
  }

  @Put('notifications/consents')
  @ApiOperation({ summary: 'Opt in or opt out of external notification channels' })
  async updateConsent(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateConsentDto,
    @Req() req: any,
  ) {
    return this.notificationsService.updateConsent(userId, dto, req.ip);
  }

  @Get('notifications/push-status')
  @ApiOperation({ summary: 'Check public push channel availability & VAPID public key if enabled' })
  async getPushAvailability() {
    const configs = await this.policyService.getPlatformChannelConfigs();
    const web = configs.find((c) => c.channel === 'WEB_PUSH');
    const mobile = configs.find((c) => c.channel === 'MOBILE_PUSH');
    return {
      webPushEnabled: Boolean(web?.isEnabled && !web?.isForcedDisabled && web?.providerConfigured),
      mobilePushEnabled: Boolean(mobile?.isEnabled && !mobile?.isForcedDisabled && mobile?.providerConfigured),
    };
  }

  @Post('notifications/devices')
  @ApiOperation({ summary: 'Register Web or Mobile push device token (FCM, APNs, Web Push)' })
  async registerDevice(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterDeviceTokenDto,
    @Req() req: any,
  ) {
    return this.deviceService.registerDevice(userId, { ...dto, sessionId: req.user?.sessionId });
  }

  @Get('notifications/devices')
  @ApiOperation({ summary: 'List registered push devices for authenticated user' })
  async listDevices(@CurrentUser('id') userId: string) {
    return this.deviceService.listUserDevices(userId);
  }

  @Delete('notifications/devices/:id')
  @ApiOperation({ summary: 'Revoke registered push device token' })
  async removeDevice(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.deviceService.removeUserDevice(userId, id);
  }

  @Post('push/subscriptions')
  @ApiOperation({ summary: 'Register browser web push subscription' })
  async registerPushSubscription(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterPushSubscriptionDto,
  ) {
    return this.notificationsService.registerPushSubscription(userId, dto);
  }

  @Get('push/subscriptions')
  @ApiOperation({ summary: 'List active push subscriptions for user' })
  async getPushSubscriptions(@CurrentUser('id') userId: string) {
    return this.notificationsService.getPushSubscriptions(userId);
  }

  @Delete('push/subscriptions/:id')
  @ApiOperation({ summary: 'Remove push subscription' })
  async deletePushSubscription(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.deletePushSubscription(userId, id);
  }
}
