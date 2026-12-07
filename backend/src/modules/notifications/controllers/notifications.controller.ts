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
import { NotificationProviderService } from '../services/notification-provider.service';
import {
  NotificationQueryDto,
  SnoozeNotificationDto,
  UpdateNotificationPreferencesDto,
  UpdateQuietHoursDto,
  RegisterPushSubscriptionDto,
  RegisterDeviceTokenDto,
  UpdateConsentDto,
  CreateNotificationMuteDto,
  PushReceiptDto,
} from '../dto/notification.dto';
import { NOTIFICATION_PROVIDER_CAPABILITIES } from '../constants/notification-provider-capabilities';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller()
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly deviceService: NotificationDeviceService,
    private readonly policyService: NotificationPolicyService,
    private readonly providerService: NotificationProviderService,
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

  @Get('notifications/provider-capabilities')
  @ApiOperation({
    summary:
      'What each notification provider supports (channels, owner scopes, reported statuses, blocked capabilities). Static; no secrets or workspace state.',
  })
  getProviderCapabilities() {
    return { contractVersion: 1, providers: NOTIFICATION_PROVIDER_CAPABILITIES };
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

  @Post('notifications/:id/acknowledge')
  @ApiOperation({ summary: 'Acknowledge a notification that asks for acknowledgement' })
  async acknowledge(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.acknowledge(userId, id);
  }

  @Get('notifications/mutes')
  @ApiOperation({ summary: 'List items the user has muted' })
  async listMutes(@CurrentUser('id') userId: string, @Query('workspaceId') workspaceId?: string) {
    return this.notificationsService.listMutes(userId, workspaceId);
  }

  @Post('notifications/mutes')
  @ApiOperation({ summary: 'Mute optional notifications about a task, project, approval, idea or department' })
  async muteResource(@CurrentUser('id') userId: string, @Body() dto: CreateNotificationMuteDto) {
    return this.notificationsService.muteResource(userId, dto);
  }

  @Delete('notifications/mutes/:muteId')
  @ApiOperation({ summary: 'Unmute an item' })
  async unmuteResource(
    @CurrentUser('id') userId: string,
    @Param('muteId', ParseUUIDPipe) muteId: string,
  ) {
    return this.notificationsService.unmuteResource(userId, muteId);
  }

  @Post('notifications/push/receipts')
  @ApiOperation({ summary: 'App receipt: confirms a push reached this device (the only source of DELIVERED for push)' })
  async pushReceipt(@CurrentUser('id') userId: string, @Body() dto: PushReceiptDto) {
    return this.deviceService.confirmPushReceipt(userId, dto.deliveryId);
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
    const webPushEnabled = Boolean(web?.isEnabled && !web?.isForcedDisabled && web?.providerConfigured);
    // The VAPID public key is public by design; browsers need it to subscribe.
    const vapid = webPushEnabled ? await this.providerService.getActiveWebPushRuntimeConfig().catch(() => null) : null;
    return {
      webPushEnabled: webPushEnabled && Boolean(vapid?.isEnabled && vapid?.isConfigured),
      vapidPublicKey: webPushEnabled && vapid?.isEnabled && vapid?.isConfigured ? vapid.publicKey : null,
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

  // Parameterized routes stay last so fixed paths such as /notifications/devices
  // are not captured as a notification id.
  @Get('notifications/:id')
  @ApiOperation({ summary: 'Authorize and resolve single notification preview & deep link' })
  async getNotification(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.openNotification(userId, id);
  }

  @Post('notifications/:id/open')
  @ApiOperation({ summary: 'Authorize deep-link open for a notification target' })
  async openNotification(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notificationsService.openNotification(userId, id);
  }
}
