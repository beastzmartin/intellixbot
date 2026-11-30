import {
  IsString,
  IsOptional,
  IsBoolean,
  IsInt,
  IsArray,
  IsEnum,
  IsEmail,
  IsNotEmpty,
  IsIn,
  IsObject,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export class PermanentDeleteWorkspaceDto {
  @ApiProperty({ description: 'Must match the exact workspace name or "DELETE" to confirm' })
  @IsString()
  @IsNotEmpty()
  confirmationText!: string;

  @ApiPropertyOptional({ description: 'Optional verification code when workspace security policy requires OTP for sensitive actions' })
  @IsString()
  @IsOptional()
  otpCode?: string;
}

export class DuplicateWorkspaceDto {
  @ApiProperty({ example: 'Acme Q4 Copy' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ enum: ['TEAM', 'ORGANIZATION', 'BUSINESS'] })
  @IsString()
  @IsOptional()
  @IsIn(['TEAM', 'ORGANIZATION', 'BUSINESS'])
  type?: string;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  copySettings?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  copyEnabledModules?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  copyRoles?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  copyTaskTemplates?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  copyProjectTemplates?: boolean;
}

export class UpdateMemberModuleAccessDto {
  @ApiProperty({ description: 'Map of moduleKey -> boolean enabled status for this member' })
  @IsObject()
  moduleAccess!: Record<string, boolean>;
}

export class ConvertGuestMemberDto {
  @ApiPropertyOptional({ description: 'Role ID to assign upon conversion (defaults to MEMBER / Employee)' })
  @IsEntityId()
  @IsOptional()
  roleId?: string;

  @ApiPropertyOptional({ enum: ['EMPLOYEE', 'MANAGER'], default: 'EMPLOYEE' })
  @IsString()
  @IsOptional()
  memberType?: 'EMPLOYEE' | 'MANAGER';

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  designation?: string;
}

export class CreateWorkspaceIdeaDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ default: 'GENERAL' })
  @IsString()
  @IsOptional()
  category?: string;

  @ApiPropertyOptional({ enum: ['DRAFT', 'EXPLORING', 'PLANNED', 'CONVERTED', 'ARCHIVED'], default: 'DRAFT' })
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional({ enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'], default: 'MEDIUM' })
  @IsString()
  @IsOptional()
  priority?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  tags?: string[];
}

export class UpdateWorkspaceIdeaDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  title?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  category?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  priority?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  linkedTaskId?: string | null;
}

export class UpdateWorkspaceSettingsDto {
  // Branding
  @ApiPropertyOptional()
  @IsOptional()
  customBranding?: Record<string, unknown>;

  // Task Settings
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  defaultTaskPriority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  defaultTaskStatuses?: unknown;

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @IsOptional()
  defaultDueDateOffsetDays?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  taskAssignmentRules?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @IsOptional()
  defaultReminderMinutes?: number | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireTaskApproval?: boolean;

  // Employee & Attendance Settings
  @ApiPropertyOptional()
  @IsArray()
  @IsOptional()
  workingDays?: number[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workStartTime?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workEndTime?: string;

  @ApiPropertyOptional()
  @IsArray()
  @IsOptional()
  weeklyHolidays?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  attendanceRules?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  leavePolicies?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  employeeOnboardingPrefs?: Record<string, unknown>;

  // Notification Settings
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  inAppNotifications?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  emailNotifications?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  whatsappNotifications?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  taskReminders?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  projectNotifications?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  attendanceAlerts?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  invitationNotifications?: boolean;

  // Security Settings
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  invitationPermissions?: string;

  @ApiPropertyOptional()
  @IsInt()
  @Min(5)
  @IsOptional()
  sessionTimeoutMinutes?: number;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  requireOtpForSensitiveAction?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  accessPolicy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  authPreferences?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  enabledModules?: string[];

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  acknowledgeDependencyWarnings?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  moduleWarningsAck?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  integrationConfigs?: Record<string, unknown>;
}

export class UpdateMemberProfileDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  fullName?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  designation?: string | null;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  reportingManagerId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employeeCode?: string;

  @ApiPropertyOptional({ description: 'Task assignment eligibility toggle for internal members' })
  @IsBoolean()
  @IsOptional()
  taskAssignmentEligible?: boolean;
}

export class RemoveOrDeactivateMemberDto {
  @ApiPropertyOptional({ description: 'Active member userId to receive unfinished tasks' })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  reassignTasksToUserId?: string;

  @ApiPropertyOptional({ description: 'Active member userId to receive owned projects' })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  reassignProjectsToUserId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reason?: string;
}

export class BulkMemberActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsEntityId({ each: true })
  memberIds!: string[];

  @ApiProperty({ enum: ['SUSPEND', 'REACTIVATE', 'DEACTIVATE', 'CHANGE_ROLE', 'CHANGE_DEPARTMENT'] })
  @IsEnum(['SUSPEND', 'REACTIVATE', 'DEACTIVATE', 'CHANGE_ROLE', 'CHANGE_DEPARTMENT'])
  action!: 'SUSPEND' | 'REACTIVATE' | 'DEACTIVATE' | 'CHANGE_ROLE' | 'CHANGE_DEPARTMENT';

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  roleId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  departmentId?: string | null;
}

export class UpdateSubscriptionDto {
  @ApiPropertyOptional({ enum: ['FREE', 'STARTER', 'PRO', 'ENTERPRISE'] })
  @IsString()
  @IsOptional()
  planCode?: string;

  @ApiPropertyOptional({ enum: ['MONTHLY', 'YEARLY'] })
  @IsString()
  @IsOptional()
  billingCycle?: string;

  @ApiPropertyOptional()
  @IsEmail()
  @IsOptional()
  billingEmail?: string;
}
