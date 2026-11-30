import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsBoolean,
  IsIn,
  IsDateString,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { IsEntityId } from '../../../common/dto/id-validators';

export class NotificationQueryDto {
  @ApiPropertyOptional({ description: 'Filter by category (ASSIGNMENT, MENTION, COMMENT, etc.)' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({ description: 'Filter by read status (true for read, false for unread)' })
  @IsOptional()
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ description: 'Include archived notifications', default: false })
  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;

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

export class UpdateNotificationPreferencesDto {
  @ApiPropertyOptional({ description: 'Workspace ID override (null for global settings)' })
  @IsOptional()
  @IsEntityId()
  workspaceId?: string;

  @ApiProperty({ description: 'Category (ASSIGNMENT, MENTION, COMMENT, REMINDER, etc.)' })
  @IsString()
  @IsNotEmpty()
  category!: string;

  @ApiPropertyOptional({ description: 'Delivery channel', default: 'IN_APP', enum: ['IN_APP', 'WEB_PUSH'] })
  @IsOptional()
  @IsIn(['IN_APP', 'WEB_PUSH'])
  channel?: string;

  @ApiProperty({ description: 'Whether notifications for this category are enabled' })
  @IsBoolean()
  enabled!: boolean;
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
