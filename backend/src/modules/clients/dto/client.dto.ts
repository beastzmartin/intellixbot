import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsEmail,
  IsBoolean,
  IsUUID,
  IsArray,
  ValidateNested,
  MaxLength,
  IsObject,
  IsInt,
  Min,
  Max,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const CLIENT_PERMISSION_KEYS = [
  'viewOverview',
  'viewProgress',
  'viewSharedTasks',
  'viewMilestones',
  'viewDeadlines',
  'viewSharedFiles',
  'downloadFiles',
  'uploadFiles',
  'addComments',
  'submitTaskRequests',
  'submitFeedback',
  'approveDeliverables',
  'receiveWhatsappUpdates',
  'receiveEmailUpdates',
] as const;

export type ClientPermissionKey = (typeof CLIENT_PERMISSION_KEYS)[number];
export type ClientPermissionsMap = Record<ClientPermissionKey, boolean>;

export const DEFAULT_CLIENT_PERMISSIONS: ClientPermissionsMap = {
  viewOverview: true,
  viewProgress: true,
  viewSharedTasks: true,
  viewMilestones: true,
  viewDeadlines: true,
  viewSharedFiles: true,
  downloadFiles: true,
  uploadFiles: true,
  addComments: true,
  submitTaskRequests: false,
  submitFeedback: true,
  approveDeliverables: true,
  receiveWhatsappUpdates: false,
  receiveEmailUpdates: true,
};

export class ClientContactInputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  fullName!: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

export class CreateClientDto {
  @ApiProperty({ enum: ['INDIVIDUAL', 'COMPANY'], default: 'COMPANY' })
  @IsOptional()
  @IsIn(['INDIVIDUAL', 'COMPANY'])
  clientType?: 'INDIVIDUAL' | 'COMPANY';

  @ApiProperty({ example: 'Acme Design Co.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  companyName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactPerson?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatarUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  logoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  internalNotes?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ClientContactInputDto)
  contacts?: ClientContactInputDto[];
}

export class UpdateClientDto {
  @IsOptional()
  @IsIn(['INDIVIDUAL', 'COMPANY'])
  clientType?: 'INDIVIDUAL' | 'COMPANY';

  @IsOptional()
  @IsString()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  companyName?: string | null;

  @IsOptional()
  @IsEmail()
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneNumber?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactPerson?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  avatarUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  logoUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  internalNotes?: string | null;

  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED'])
  status?: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
}

export class AttachExistingClientDto {
  @IsUUID('4')
  clientId!: string;

  @IsOptional()
  @IsUUID('4')
  contactId?: string;

  @IsOptional()
  @IsIn(['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'])
  projectRole?: string;

  @IsOptional()
  @IsObject()
  permissions?: Partial<ClientPermissionsMap>;

  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_SUMMARY', 'WEEKLY_SUMMARY', 'IMPORTANT_ONLY'])
  notificationFrequency?: string;

  @IsOptional()
  @IsBoolean()
  receiveWhatsappUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  receiveEmailUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  sendInviteNotification?: boolean;

  @IsOptional()
  @IsBoolean()
  sendViaWhatsapp?: boolean;

  @IsOptional()
  @IsBoolean()
  sendViaEmail?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  personalMessage?: string;
}

export class InviteNewProjectClientDto {
  @IsOptional()
  @IsIn(['INDIVIDUAL', 'COMPANY'])
  clientType?: 'INDIVIDUAL' | 'COMPANY';

  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  companyName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  contactPerson?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phoneNumber?: string;

  @IsOptional()
  @IsIn(['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'])
  projectRole?: string;

  @IsOptional()
  @IsObject()
  permissions?: Partial<ClientPermissionsMap>;

  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_SUMMARY', 'WEEKLY_SUMMARY', 'IMPORTANT_ONLY'])
  notificationFrequency?: string;

  @IsOptional()
  @IsBoolean()
  receiveWhatsappUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  receiveEmailUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  sendViaWhatsapp?: boolean;

  @IsOptional()
  @IsBoolean()
  sendViaEmail?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  personalMessage?: string;

  @IsOptional()
  @IsString()
  expiresInDays?: string;
}

export class UpdateProjectClientAccessDto {
  @IsOptional()
  @IsIn(['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'])
  projectRole?: string;

  @IsOptional()
  @IsIn(['INVITED', 'ACTIVE', 'SUSPENDED', 'REVOKED'])
  status?: 'INVITED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

  @IsOptional()
  @IsObject()
  permissions?: Partial<ClientPermissionsMap>;

  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_SUMMARY', 'WEEKLY_SUMMARY', 'IMPORTANT_ONLY'])
  notificationFrequency?: string;

  @IsOptional()
  @IsBoolean()
  receiveWhatsappUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  receiveEmailUpdates?: boolean;
}

export class AcceptClientInvitationDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;
}

export class CreateClientApprovalRequestDto {
  @IsIn(['TASK', 'MILESTONE', 'FILE', 'DELIVERABLE'])
  entityType!: 'TASK' | 'MILESTONE' | 'FILE' | 'DELIVERABLE';

  @IsString()
  @IsNotEmpty()
  entityId!: string;

  @IsOptional()
  @IsUUID('4')
  clientId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supportingFileIds?: string[];
}

export class DecideClientApprovalDto {
  @IsIn(['APPROVED', 'CHANGES_REQUESTED', 'REJECTED'])
  decision!: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';

  /** The version the client looked at (`submissionCount`); an answer to an older one is refused. */
  @IsOptional()
  @IsInt()
  @Min(1)
  submissionCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supportingFileIds?: string[];
}

export class ResubmitClientApprovalDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  supportingFileIds?: string[];
}

export class ClientPortalTaskRequestDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsIn(['LOW', 'MEDIUM', 'HIGH', 'URGENT'])
  priority?: string;

  @IsOptional()
  @IsString()
  dueDate?: string;
}

export class ClientPortalCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content!: string;

  @IsOptional()
  @IsString()
  parentCommentId?: string;
}

export class ClientPortalPreferencesDto {
  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_SUMMARY', 'WEEKLY_SUMMARY', 'IMPORTANT_ONLY'])
  notificationFrequency?: string;

  @IsOptional()
  @IsBoolean()
  receiveWhatsappUpdates?: boolean;

  @IsOptional()
  @IsBoolean()
  receiveEmailUpdates?: boolean;
}

export class UploadClientPortalFileDto {
  @ApiProperty({ description: 'Original uploaded file name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  originalFileName!: string;

  @ApiProperty({ description: 'Declared MIME type' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  mimeType!: string;

  @ApiPropertyOptional({ description: 'Client-reported byte size (verified server-side from decoded content)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(25 * 1024 * 1024)
  sizeBytes?: number;

  @ApiPropertyOptional({ description: 'Base64-encoded file bytes' })
  @IsString()
  @IsNotEmpty()
  contentBase64!: string;

  @ApiPropertyOptional({ description: 'Optional file description' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;
}

export class UpdateClientPortalProfileDto {
  @ApiPropertyOptional({ description: 'Client display name' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName?: string;

  @ApiPropertyOptional({ description: 'Verified account email address' })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiPropertyOptional({ description: 'Preferred IANA timezone identifier' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  timezone?: string;
}
