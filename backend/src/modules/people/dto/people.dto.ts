import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { LOGIN_METHODS } from '../../auth/auth.constants';
import { InvitationPermissionOverrideDto } from '../../invitations/dto/invitation.dto';
import { ACCOUNT_TYPES, AccountType, ACTIVATION_METHODS } from '../people.constants';

const EMPLOYMENT = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'FREELANCE'];

export class CheckIdentityDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(254)
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  phoneNumber?: string;
}

export class AccessOptionsDto {
  @ApiProperty({ enum: ACCOUNT_TYPES })
  @IsIn(ACCOUNT_TYPES)
  accountType!: AccountType;

  @ApiPropertyOptional({ description: 'Required for CUSTOM; ignored for guests and collaborators' })
  @IsString()
  @IsOptional()
  roleId?: string;

  @ApiPropertyOptional({ enum: LOGIN_METHODS, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(LOGIN_METHODS, { each: true })
  @IsOptional()
  allowedLoginMethods?: string[];

  @ApiPropertyOptional({ enum: ACTIVATION_METHODS, default: 'WHATSAPP' })
  @IsIn(ACTIVATION_METHODS)
  @IsOptional()
  activationMethod?: (typeof ACTIVATION_METHODS)[number];

  @ApiPropertyOptional({ description: 'Workspace access ends at this time' })
  @IsDateString()
  @IsOptional()
  accessExpiresAt?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  moduleAccess?: Record<string, boolean>;

  @ApiPropertyOptional({ type: [InvitationPermissionOverrideDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => InvitationPermissionOverrideDto)
  @IsOptional()
  customPermissions?: InvitationPermissionOverrideDto[];

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(100)
  @IsOptional()
  designation?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  additionalDepartmentIds?: string[];

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  reportingManagerId?: string;

  @ApiPropertyOptional({ enum: EMPLOYMENT })
  @IsIn(EMPLOYMENT)
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  joiningDate?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  projectIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  taskIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  managedDepartmentIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  managedProjectIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  reportingUserIds?: string[];

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  guestPermissions?: Record<string, boolean>;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  taskAssignmentEligible?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  sendViaWhatsapp?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  sendViaEmail?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  notifyReportingManager?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  personalMessage?: string;
}

export class CreateAccountDto extends AccessOptionsDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  fullName!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(254)
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  alternatePhone?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  avatarUrl?: string;

  @ApiPropertyOptional()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9_\-/]{0,29}$/, {
    message: 'Employee ID may use letters, numbers, - and _.',
  })
  @IsOptional()
  employeeCode?: string;

  @ApiPropertyOptional({ description: 'Repeating a request with the same key never creates twice' })
  @IsString()
  @MaxLength(80)
  @IsOptional()
  idempotencyKey?: string;

  // --- External client only ---
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(160)
  @IsOptional()
  companyName?: string;

  @ApiPropertyOptional({ description: 'Existing client organization to add this contact to' })
  @IsString()
  @IsOptional()
  clientId?: string;

  @ApiPropertyOptional({ enum: ['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'] })
  @IsIn(['EXTERNAL_CLIENT', 'CLIENT_APPROVER', 'CLIENT_VIEWER'])
  @IsOptional()
  clientRole?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  clientPermissions?: Record<string, boolean>;
}

export class BulkAccountRowDto {
  @ApiProperty()
  @IsString()
  @MaxLength(80)
  fullName!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(254)
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional({ description: 'Overrides the common account type' })
  @IsString()
  @MaxLength(40)
  @IsOptional()
  accountType?: string;

  @ApiPropertyOptional({ description: 'Department name or id' })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  department?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(100)
  @IsOptional()
  designation?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(30)
  @IsOptional()
  employeeCode?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(160)
  @IsOptional()
  companyName?: string;
}

export class BulkAccountsDto {
  @ApiProperty({ type: [BulkAccountRowDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => BulkAccountRowDto)
  rows!: BulkAccountRowDto[];

  @ApiProperty({ type: AccessOptionsDto })
  @ValidateNested()
  @Type(() => AccessOptionsDto)
  common!: AccessOptionsDto;

  @ApiPropertyOptional({ description: 'Validate only; nothing is created or sent' })
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;

  @ApiProperty({ description: 'Makes re-submitting the same batch safe' })
  @IsString()
  @MinLength(8)
  @MaxLength(60)
  batchKey!: string;
}

export class UpdatePendingContactDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(254)
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  phoneNumber?: string;
}

export class ResendActivationDto {
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  sendViaWhatsapp?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  sendViaEmail?: boolean;
}

export class UpdateMemberAccessDto {
  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((o: UpdateMemberAccessDto) => o.accessExpiresAt !== null)
  @IsDateString()
  @IsOptional()
  accessExpiresAt?: string | null;

  @ApiPropertyOptional({ nullable: true, isArray: true, enum: LOGIN_METHODS })
  @ValidateIf((o: UpdateMemberAccessDto) => o.allowedLoginMethods !== null)
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(LOGIN_METHODS, { each: true })
  @IsOptional()
  allowedLoginMethods?: string[] | null;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  projectIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  taskIds?: string[];

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  guestPermissions?: Record<string, boolean>;
}

export class DepartmentLinkDto {
  @ApiProperty()
  @IsString()
  departmentId!: string;

  @ApiProperty({ enum: ['HEAD', 'MANAGER', 'MEMBER'] })
  @IsIn(['HEAD', 'MANAGER', 'MEMBER'])
  role!: string;
}

export class SetMemberDepartmentsDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  primaryDepartmentId?: string | null;

  @ApiProperty({ type: [DepartmentLinkDto] })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => DepartmentLinkDto)
  departments!: DepartmentLinkDto[];
}

export class ProjectLinkDto {
  @ApiProperty()
  @IsString()
  projectId!: string;

  @ApiProperty({ enum: ['MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'] })
  @IsIn(['MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'])
  role!: string;
}

export class SetMemberProjectsDto {
  @ApiProperty({ type: [ProjectLinkDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ProjectLinkDto)
  projects!: ProjectLinkDto[];
}

export class StartActivationDto {
  @ApiProperty()
  @IsString()
  token!: string;

  @ApiProperty({ enum: ['WHATSAPP', 'EMAIL'] })
  @IsIn(['WHATSAPP', 'EMAIL'])
  channel!: 'WHATSAPP' | 'EMAIL';
}

export class VerifyActivationDto {
  @ApiProperty()
  @IsString()
  token!: string;

  @ApiProperty()
  @IsString()
  challengeId!: string;

  @ApiProperty()
  @IsString()
  otp!: string;

  @ApiPropertyOptional({ description: 'Name for a new account' })
  @IsString()
  @MaxLength(50)
  @IsOptional()
  displayName?: string;

  @ApiProperty({ description: 'Required when a new account is being activated' })
  @IsBoolean()
  @IsOptional()
  acceptTerms?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;
}
