import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEmail,
  IsBoolean,
  IsDateString,
  IsArray,
  IsObject,
  ValidateNested,
  IsInt,
  IsIn,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEntityId, NormalizeIdArray, NormalizeOptionalId } from '../../../common/dto/id-validators';

export class InvitationPermissionOverrideDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  permissionKey!: string;

  @ApiProperty({ enum: ['ALLOW', 'DENY'] })
  @IsString()
  @IsNotEmpty()
  effect!: 'ALLOW' | 'DENY';

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  scope?: string;
}

export class CreateInvitationDto {
  @ApiPropertyOptional({
    example: '+919876543210',
    description: 'Recipient mobile number (E.164 formatted)',
  })
  @IsString()
  @IsOptional()
  recipientPhoneNumber?: string;

  @ApiPropertyOptional({
    example: 'alex@company.com',
    description: 'Recipient email address',
  })
  @IsEmail()
  @IsOptional()
  recipientEmail?: string;

  @ApiPropertyOptional({ example: 'Alex Rivera' })
  @IsString()
  @IsOptional()
  fullName?: string;

  @ApiPropertyOptional({
    enum: [
      'EMPLOYEE',
      'MANAGER',
      'ADMIN',
      'DEPARTMENT_MEMBER',
      'PROJECT_COLLABORATOR',
      'EXTERNAL_CLIENT',
      'GUEST',
    ],
    default: 'EMPLOYEE',
  })
  @IsString()
  @IsOptional()
  @IsIn([
    'EMPLOYEE',
    'MANAGER',
    'ADMIN',
    'DEPARTMENT_MEMBER',
    'PROJECT_COLLABORATOR',
    'EXTERNAL_CLIENT',
    'GUEST',
  ])
  invitationType?: string;

  @ApiPropertyOptional({
    example: 'role-uuid-123',
    description: 'ID of the role to assign upon acceptance (auto-resolved from invitationType if omitted)',
  })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  roleId?: string;

  @ApiPropertyOptional({
    example: 'org-uuid-123',
    description: 'Target organization ID (if inviting to org)',
  })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  organizationId?: string;

  @ApiPropertyOptional({
    example: 'ws-uuid-123',
    description: 'Target workspace ID (if inviting to workspace)',
  })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  workspaceId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  @IsOptional()
  departmentIds?: string[];

  @ApiPropertyOptional({ enum: ['HEAD', 'MANAGER', 'MEMBER'], default: 'MEMBER' })
  @IsString()
  @IsOptional()
  departmentRole?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  @IsOptional()
  projectIds?: string[];

  @ApiPropertyOptional({ enum: ['LEAD', 'MANAGER', 'MEMBER', 'VIEWER', 'PROJECT_COLLABORATOR'] })
  @IsString()
  @IsOptional()
  projectRole?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  designation?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  reportingManagerId?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @ApiPropertyOptional({ default: 'FULL_TIME' })
  @IsString()
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional({ type: [InvitationPermissionOverrideDto] })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => InvitationPermissionOverrideDto)
  customPermissions?: InvitationPermissionOverrideDto[];

  @ApiPropertyOptional({ description: 'Per-member module access map (e.g. { attendance: true, reports: false })' })
  @IsObject()
  @IsOptional()
  moduleAccess?: Record<string, boolean>;

  @ApiPropertyOptional({ type: [String], description: 'Optional specific task IDs for temporary guest access' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  @IsOptional()
  scopedTaskIds?: string[];

  @ApiPropertyOptional({ description: 'Guest permissions (readOnly, canComment, canAccessFiles)' })
  @IsObject()
  @IsOptional()
  guestPermissions?: Record<string, boolean>;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  taskAssignmentEligible?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  isReusableLink?: boolean;

  @ApiPropertyOptional({ description: 'Max redemptions allowed when isReusableLink is true' })
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  maxUses?: number;

  @ApiPropertyOptional({ default: true })
  @IsBoolean()
  @IsOptional()
  assignDirectlyIfExisting?: boolean;

  // External client delegation fields
  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  clientId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  clientName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  companyName?: string;

  @ApiPropertyOptional({ enum: ['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'] })
  @IsString()
  @IsOptional()
  clientRole?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  clientPermissions?: Record<string, boolean>;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  personalMessage?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  expiresAt?: string;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  sendViaWhatsapp?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  sendViaEmail?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  allowLinkOnly?: boolean;
}

export class BulkCreateInvitationsDto {
  @ApiProperty({ type: [CreateInvitationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateInvitationDto)
  invitations!: CreateInvitationDto[];
}

export class CsvImportInvitationsDto {
  @ApiProperty({ description: 'CSV text with header: fullName,email,phone,roleId,departmentId,designation,employmentType' })
  @IsString()
  @IsNotEmpty()
  csvContent!: string;

  @ApiPropertyOptional({ description: 'Fallback roleId if not specified per CSV row' })
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  defaultRoleId?: string;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  sendViaWhatsapp?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  sendViaEmail?: boolean;
}

export class UpdateInvitationDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  fullName?: string;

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

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  @IsOptional()
  departmentIds?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  departmentRole?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  @IsOptional()
  projectIds?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  projectRole?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  moduleAccess?: Record<string, boolean>;

  @ApiPropertyOptional({ type: [InvitationPermissionOverrideDto] })
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => InvitationPermissionOverrideDto)
  customPermissions?: InvitationPermissionOverrideDto[];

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
  @IsDateString()
  @IsOptional()
  joiningDate?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  personalMessage?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  expiresAt?: string;
}

export class ExtendInvitationDto {
  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  expiresAt?: string;

  @ApiPropertyOptional({ default: 7 })
  @IsInt()
  @Min(1)
  @Max(90)
  @IsOptional()
  extendDays?: number;
}

export class AcceptInvitationDto {
  @ApiPropertyOptional({
    example: '48b1...e7f9',
    description: 'Optional shareable invitation token',
  })
  @IsString()
  @IsOptional()
  token?: string;
}

export class UpdateDeliveryStatusDto {
  @ApiProperty({ enum: ['SENT', 'DELIVERED', 'FAILED'] })
  @IsString()
  @IsNotEmpty()
  deliveryStatus!: 'SENT' | 'DELIVERED' | 'FAILED';

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  providerMessageId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  errorMessage?: string;
}
