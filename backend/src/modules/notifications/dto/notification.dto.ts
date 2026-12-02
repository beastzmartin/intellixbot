import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsIn,
  IsDateString,
  IsInt,
  IsArray,
  ValidateNested,
  Min,
  Max,
} from 'class-validator';
import { IsEntityId } from '../../../common/dto/id-validators';

export class NotificationQueryDto {
  @ApiPropertyOptional({ description: 'Filter by category (ASSIGNMENT, MENTION, COMMENT, etc.)' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Filter by priority (LOW, MEDIUM, HIGH, URGENT)' })
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional({ description: 'Search title or body text' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by read status (true for read, false for unread)' })
  @IsOptional()
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ description: 'Filter unread only', default: false })
  @IsOptional()
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ description: 'Include archived notifications', default: false })
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;

  @ApiPropertyOptional({ description: 'Alias for archive filter (false hides archived)', default: false })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ description: 'Workspace ID filter' })
  @IsOptional()
  @IsEntityId()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'Pagination limit', default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Pagination offset', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}

export class SnoozeNotificationDto {
  @ApiProperty({ description: 'ISO 8601 timestamp until which notification should be snoozed' })
  @IsDateString()
  @IsNotEmpty()
  snoozedUntil!: string;
}

export class PreferenceItemDto {
  @ApiPropertyOptional({ description: 'Workspace ID override (null for global settings)' })
  @IsOptional()
  @IsEntityId()
  workspaceId?: string | null;

  @ApiProperty({ description: 'Category (ASSIGNMENT, MENTION, COMMENT, REMINDER, etc.)' })
  @IsString()
  @IsNotEmpty()
  category!: string;

  @ApiPropertyOptional({ description: 'Event key override or * for category default', default: '*' })
  @IsOptional()
  @IsString()
  eventKey?: string;

  @ApiPropertyOptional({
    description: 'Delivery channel',
    default: 'IN_APP',
    enum: ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'],
  })
  @IsOptional()
  @IsIn(['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'])
  channel?: string;

  @ApiProperty({ description: 'Whether notifications are enabled' })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ enum: ['INSTANT', 'DAILY_DIGEST', 'WEEKLY_DIGEST'] })
  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_DIGEST', 'WEEKLY_DIGEST'])
  deliveryFrequency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  soundEnabled?: boolean;
}

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ description: 'Workspace ID override (null for global settings)' })
  @IsOptional()
  @IsEntityId()
  workspaceId?: string | null;

  @ApiPropertyOptional({ description: 'Category (ASSIGNMENT, MENTION, COMMENT, REMINDER, etc.)' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Event key override or * for category default' })
  @IsOptional()
  @IsString()
  eventKey?: string;

  @ApiPropertyOptional({
    description: 'Delivery channel',
    default: 'IN_APP',
    enum: ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'],
  })
  @IsOptional()
  @IsIn(['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'])
  channel?: string;

  @ApiPropertyOptional({ description: 'Whether notifications for this category are enabled' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: ['INSTANT', 'DAILY_DIGEST', 'WEEKLY_DIGEST'] })
  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_DIGEST', 'WEEKLY_DIGEST'])
  deliveryFrequency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  soundEnabled?: boolean;

  @ApiPropertyOptional({ type: [PreferenceItemDto], description: 'Bulk preference updates' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  preferences?: PreferenceItemDto[];
}

export class UpdateQuietHoursDto {
  @ApiProperty({ description: 'Enable quiet hours interruption suppression' })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({ description: 'Start time in HH:mm format', default: '22:00' })
  @IsOptional()
  @IsString()
  startTime?: string;

  @ApiPropertyOptional({ description: 'End time in HH:mm format', default: '08:00' })
  @IsOptional()
  @IsString()
  endTime?: string;

  @ApiPropertyOptional({ description: 'Active days of week (comma-separated, 1=Mon .. 7=Sun)' })
  @IsOptional()
  @IsString()
  daysOfWeek?: string;

  @ApiPropertyOptional({ description: 'User timezone', default: 'UTC' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Temporary DND until timestamp (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  dndUntil?: string | null;

  @ApiPropertyOptional({ enum: ['NONE', 'SUPPRESS_WEEKEND', 'URGENT_ONLY'] })
  @IsOptional()
  @IsString()
  weekendPreference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  weekendDays?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  holidayCalendarEnabled?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedUrgentCategories?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  digestEnabled?: boolean;

  @ApiPropertyOptional({ enum: ['DAILY', 'WEEKLY'] })
  @IsOptional()
  @IsIn(['DAILY', 'WEEKLY'])
  digestFrequency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  digestTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  digestWeekday?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  soundEnabled?: boolean;
}

export class RegisterPushSubscriptionDto {
  @ApiProperty({ description: 'Push subscription endpoint URL' })
  @IsString()
  @IsNotEmpty()
  endpoint!: string;

  @ApiProperty({ description: 'Auth secret key' })
  @IsString()
  @IsNotEmpty()
  auth!: string;

  @ApiProperty({ description: 'P256dh public key' })
  @IsString()
  @IsNotEmpty()
  p256dh!: string;

  @ApiPropertyOptional({ description: 'Platform identifier', default: 'WEB', enum: ['WEB', 'ANDROID', 'IOS'] })
  @IsOptional()
  @IsIn(['WEB', 'ANDROID', 'IOS'])
  platform?: string;
}

export class RegisterDeviceTokenDto {
  @ApiProperty({ enum: ['WEB', 'ANDROID', 'IOS'] })
  @IsIn(['WEB', 'ANDROID', 'IOS'])
  platform!: 'WEB' | 'ANDROID' | 'IOS';

  @ApiPropertyOptional({ enum: ['WEB_PUSH', 'FCM', 'APNS'] })
  @IsOptional()
  @IsIn(['WEB_PUSH', 'FCM', 'APNS'])
  providerType?: 'WEB_PUSH' | 'FCM' | 'APNS';

  @ApiProperty({ description: 'Push registration token or subscription endpoint' })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endpoint?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  p256dh?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  authSecret?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deviceName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deviceModel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  osVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  appVersion?: string;
}

export class UpdateConsentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsEntityId()
  workspaceId?: string | null;

  @ApiProperty({ enum: ['WHATSAPP', 'EMAIL', 'WEB_PUSH', 'MOBILE_PUSH'] })
  @IsIn(['WHATSAPP', 'EMAIL', 'WEB_PUSH', 'MOBILE_PUSH'])
  channel!: 'WHATSAPP' | 'EMAIL' | 'WEB_PUSH' | 'MOBILE_PUSH';

  @ApiPropertyOptional({ default: 'ALL' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiProperty({ enum: ['OPTED_IN', 'OPTED_OUT'] })
  @IsIn(['OPTED_IN', 'OPTED_OUT'])
  status!: 'OPTED_IN' | 'OPTED_OUT';
}
