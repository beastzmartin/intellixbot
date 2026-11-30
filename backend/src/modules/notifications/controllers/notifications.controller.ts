import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiParam, ApiQuery } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { NotificationsService } from '../services/notifications.service';
import {
  NotificationQueryDto,
  SnoozeNotificationDto,
  UpdateNotificationPreferencesDto,
  UpdateQuietHoursDto,
  RegisterPushSubscriptionDto,
} from '../dto/notification.dto';

@ApiTags('Notifications & Collaboration')
@Controller()
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('notifications')
  @ApiOperation({ summary: 'Get paginated notifications for current user' })
  async getNotifications(
    @CurrentUser('id') userId: string,
    @Query() query: NotificationQueryDto,
  ) {
    return this.notificationsService.getNotifications(userId, query);
  }

  @Get('notifications/unread-count')
  @ApiOperation({ summary: 'Get unread notification count badge (optionally workspace-scoped)' })
  @ApiQuery({ name: 'workspaceId', required: false, description: 'Optional workspace ID filter' })
  async getUnreadCount(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.getUnreadCount(userId, workspaceId);
  }

  @Get('notifications/unread-by-workspace')
  @ApiOperation({ summary: 'Get unread notification counts grouped by workspace ID' })
  async getUnreadByWorkspace(@CurrentUser('id') userId: string) {
    return this.notificationsService.getUnreadCountsByWorkspace(userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a notification as read' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async markAsRead(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.markAsRead(userId, id);
  }

  @Post('notifications/:id/unread')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a notification as unread' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async markAsUnread(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.markAsUnread(userId, id);
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all unread notifications as read' })
  @ApiQuery({ name: 'workspaceId', required: false, description: 'Optional workspace filter' })
  async markAllAsRead(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.markAllAsRead(userId, workspaceId);
  }

  @Post('notifications/:id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Archive a notification' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async archiveNotification(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.archiveNotification(userId, id);
  }

  @Post('notifications/:id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restore an archived notification' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async restoreNotification(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.restoreNotification(userId, id);
  }

  @Post('notifications/:id/snooze')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Snooze notification until a future time' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async snoozeNotification(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: SnoozeNotificationDto,
  ) {
    return this.notificationsService.snoozeNotification(userId, id, dto);
  }

  @Delete('notifications/:id/snooze')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel notification snooze' })
  @ApiParam({ name: 'id', description: 'Notification UUID' })
  async cancelSnooze(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.cancelSnooze(userId, id);
  }

  @Get('notifications/preferences')
  @ApiOperation({ summary: 'Get user notification preferences' })
  @ApiQuery({ name: 'workspaceId', required: false, description: 'Optional workspace override filter' })
  async getPreferences(
    @CurrentUser('id') userId: string,
    @Query('workspaceId') workspaceId?: string,
  ) {
    return this.notificationsService.getPreferences(userId, workspaceId);
  }

  @Patch('notifications/preferences')
  @ApiOperation({ summary: 'Update or set notification preferences' })
  async updatePreferences(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.notificationsService.updatePreferences(userId, dto);
  }

  @Get('notifications/quiet-hours')
  @ApiOperation({ summary: 'Get quiet hours and DND settings' })
  async getQuietHours(@CurrentUser('id') userId: string) {
    return this.notificationsService.getQuietHours(userId);
  }

  @Patch('notifications/quiet-hours')
  @ApiOperation({ summary: 'Update quiet hours and DND settings' })
  async updateQuietHours(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateQuietHoursDto,
  ) {
    return this.notificationsService.updateQuietHours(userId, dto);
  }

  @Post('push/subscriptions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a web or device push subscription' })
  async registerPushSubscription(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterPushSubscriptionDto,
  ) {
    return this.notificationsService.registerPushSubscription(userId, dto);
  }

  @Get('push/subscriptions')
  @ApiOperation({ summary: 'List active push subscriptions' })
  async getPushSubscriptions(@CurrentUser('id') userId: string) {
    return this.notificationsService.getPushSubscriptions(userId);
  }

  @Delete('push/subscriptions/:id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a push subscription' })
  @ApiParam({ name: 'id', description: 'Push Subscription UUID' })
  async deletePushSubscription(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.deletePushSubscription(userId, id);
  }
}
