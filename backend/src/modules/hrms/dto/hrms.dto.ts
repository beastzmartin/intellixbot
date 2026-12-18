import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  HRMS_CUSTOM_FIELD_SECTIONS,
  HRMS_CUSTOM_FIELD_TYPES,
  HRMS_DOCUMENT_CATEGORIES,
  HRMS_DOCUMENT_VISIBILITIES,
  HRMS_EMPLOYMENT_STATUSES,
  HRMS_EMPLOYMENT_TYPES,
  HRMS_WORK_MODES,
} from '../constants/hrms.constants';

export class HrmsEmergencyContactDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(80) relationship!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(40) phone!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) alternatePhone?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) email?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(300) address?: string;
}

export class HrmsQualificationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) degree!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) institution!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) fieldOfStudy?: string;
  @ApiPropertyOptional() @IsInt() @IsOptional() startYear?: number;
  @ApiPropertyOptional() @IsInt() @IsOptional() endYear?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(60) grade?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) certificateNumber?: string;
}

export class HrmsPreviousEmploymentDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) company!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) designation!: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() startDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() endDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) location?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(300) reasonForLeaving?: string;
}

export class HrmsBankDetailsDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) accountHolderName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) bankName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) accountNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) routingOrIfsc?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) branchName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) accountType?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(60) taxId?: string;
}

export class HrmsConfidentialInfoDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) nationalId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) passportNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) socialSecurityNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) compensationCurrency?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) payFrequency?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) ctcAmount?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(60) backgroundCheckStatus?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(2000) hrNotes?: string;
}

export class CreateHrmsEmployeeDto {
  @ApiPropertyOptional({ description: 'Optional existing workspace member userId to link without duplication' })
  @IsString()
  @IsOptional()
  userId?: string | null;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  fullName!: string;

  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) firstName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) lastName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) employeeCode?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() email?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() workEmail?: string;
  @ApiPropertyOptional() @IsEmail() @IsOptional() personalEmail?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) phoneNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) alternatePhone?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() teamId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() designationId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) designation?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() jobGradeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() categoryId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() primaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() secondaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() reportingManagerId?: string | null;

  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_TYPES })
  @IsIn(HRMS_EMPLOYMENT_TYPES)
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_STATUSES })
  @IsIn(HRMS_EMPLOYMENT_STATUSES)
  @IsOptional()
  status?: string;

  @ApiPropertyOptional({ enum: HRMS_WORK_MODES })
  @IsIn(HRMS_WORK_MODES)
  @IsOptional()
  workMode?: string | null;

  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) workLocation?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() joiningDate?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() probationEndDate?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() confirmationDate?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional() @IsObject() @IsOptional() personalInfo?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [HrmsEmergencyContactDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsEmergencyContactDto)
  @IsOptional()
  emergencyContacts?: HrmsEmergencyContactDto[];

  @ApiPropertyOptional({ type: [HrmsQualificationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsQualificationDto)
  @IsOptional()
  qualifications?: HrmsQualificationDto[];

  @ApiPropertyOptional({ type: [HrmsPreviousEmploymentDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsPreviousEmploymentDto)
  @IsOptional()
  previousEmployment?: HrmsPreviousEmploymentDto[];

  @ApiPropertyOptional()
  @ValidateNested()
  @Type(() => HrmsBankDetailsDto)
  @IsOptional()
  bankDetails?: HrmsBankDetailsDto;

  @ApiPropertyOptional()
  @ValidateNested()
  @Type(() => HrmsConfidentialInfoDto)
  @IsOptional()
  confidentialInfo?: HrmsConfidentialInfoDto;

  @ApiPropertyOptional() @IsObject() @IsOptional() customFieldValues?: Record<string, unknown>;
}

export class UpdateHrmsEmployeeDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) fullName?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) firstName?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) lastName?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) employeeCode?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) email?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) workEmail?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) personalEmail?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) phoneNumber?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) alternatePhone?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() teamId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() designationId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) designation?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() jobGradeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() categoryId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() primaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() secondaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() reportingManagerId?: string | null;

  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_TYPES })
  @IsIn(HRMS_EMPLOYMENT_TYPES)
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_STATUSES })
  @IsIn(HRMS_EMPLOYMENT_STATUSES)
  @IsOptional()
  status?: string;

  @ApiPropertyOptional({ enum: HRMS_WORK_MODES })
  @IsIn(HRMS_WORK_MODES)
  @IsOptional()
  workMode?: string | null;

  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) workLocation?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() joiningDate?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() probationEndDate?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() confirmationDate?: string | null;
  @ApiPropertyOptional() @IsDateString() @IsOptional() exitDate?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) exitReason?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional() @IsObject() @IsOptional() personalInfo?: Record<string, unknown> | null;

  @ApiPropertyOptional({ type: [HrmsEmergencyContactDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsEmergencyContactDto)
  @IsOptional()
  emergencyContacts?: HrmsEmergencyContactDto[];

  @ApiPropertyOptional({ type: [HrmsQualificationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsQualificationDto)
  @IsOptional()
  qualifications?: HrmsQualificationDto[];

  @ApiPropertyOptional({ type: [HrmsPreviousEmploymentDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HrmsPreviousEmploymentDto)
  @IsOptional()
  previousEmployment?: HrmsPreviousEmploymentDto[];

  @ApiPropertyOptional()
  @ValidateNested()
  @Type(() => HrmsBankDetailsDto)
  @IsOptional()
  bankDetails?: HrmsBankDetailsDto;

  @ApiPropertyOptional()
  @ValidateNested()
  @Type(() => HrmsConfidentialInfoDto)
  @IsOptional()
  confidentialInfo?: HrmsConfidentialInfoDto;

  @ApiPropertyOptional() @IsObject() @IsOptional() customFieldValues?: Record<string, unknown>;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) changeReason?: string;
}

export class LinkEmployeeMemberDto {
  @ApiProperty() @IsString() @IsNotEmpty() userId!: string;
}

export class TransferOrPromoteEmployeeDto {
  @ApiProperty({ enum: ['TRANSFER', 'PROMOTION', 'PROBATION_CONFIRMED', 'STATUS_CHANGE'] })
  @IsIn(['TRANSFER', 'PROMOTION', 'PROBATION_CONFIRMED', 'STATUS_CHANGE'])
  changeType!: 'TRANSFER' | 'PROMOTION' | 'PROBATION_CONFIRMED' | 'STATUS_CHANGE';

  @ApiPropertyOptional() @IsDateString() @IsOptional() effectiveDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() teamId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() designationId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() designation?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() jobGradeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() primaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() secondaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_STATUSES }) @IsIn(HRMS_EMPLOYMENT_STATUSES) @IsOptional() status?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) reason?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(1000) notes?: string;
}

export class ArchiveEmployeeDto {
  @ApiPropertyOptional({ enum: ['RESIGNED', 'TERMINATED', 'SUSPENDED', 'DEACTIVATED'] })
  @IsIn(['RESIGNED', 'TERMINATED', 'SUSPENDED', 'DEACTIVATED'])
  @IsOptional()
  status?: string;

  @ApiPropertyOptional() @IsDateString() @IsOptional() exitDate?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) exitReason?: string;
}

export class BulkEmployeeActionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  employeeIds!: string[];

  @ApiProperty({ enum: ['UPDATE', 'TRANSFER', 'ARCHIVE', 'RESTORE'] })
  @IsIn(['UPDATE', 'TRANSFER', 'ARCHIVE', 'RESTORE'])
  action!: 'UPDATE' | 'TRANSFER' | 'ARCHIVE' | 'RESTORE';

  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() teamId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() categoryId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() primaryManagerEmployeeId?: string | null;
  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_STATUSES }) @IsIn(HRMS_EMPLOYMENT_STATUSES) @IsOptional() status?: string;
  @ApiPropertyOptional({ enum: HRMS_EMPLOYMENT_TYPES }) @IsIn(HRMS_EMPLOYMENT_TYPES) @IsOptional() employmentType?: string;
  @ApiPropertyOptional({ type: [String] }) @IsArray() @IsString({ each: true }) @IsOptional() addTags?: string[];
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) reason?: string;
}

export class BulkImportEmployeesDto {
  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;

  @ApiProperty({ type: [CreateHrmsEmployeeDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateHrmsEmployeeDto)
  rows!: CreateHrmsEmployeeDto[];
}

// --- Org Structure DTOs ---

export class UpsertLegalEntityDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) code?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) registrationNumber?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) taxId?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(300) address?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) email?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isDefault?: boolean;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertBranchDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) code?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() legalEntityId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(300) address?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) state?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(30) postalCode?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(60) timezone?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(160) email?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() headEmployeeId?: string | null;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isHeadquarters?: boolean;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertJobGradeDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(30) code!: string;
  @ApiPropertyOptional() @IsInt() @Min(0) @Max(1000) @IsOptional() rankOrder?: number;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) description?: string;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() minSalary?: number | null;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() maxSalary?: number | null;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(10) currency?: string;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertDesignationDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(30) code?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) description?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() jobGradeId?: string | null;
  @ApiPropertyOptional() @IsInt() @Min(1) @Max(50) @IsOptional() level?: number;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertHrmsTeamDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(30) code?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) description?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() departmentId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() branchId?: string | null;
  @ApiPropertyOptional() @IsString() @IsOptional() leadEmployeeId?: string | null;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertEmployeeCategoryDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(30) code?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(20) color?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) description?: string;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'INACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class UpsertHrmsCustomFieldDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(60) key!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) label!: string;
  @ApiProperty({ enum: HRMS_CUSTOM_FIELD_TYPES }) @IsIn(HRMS_CUSTOM_FIELD_TYPES) fieldType!: string;
  @ApiPropertyOptional({ enum: HRMS_CUSTOM_FIELD_SECTIONS }) @IsIn(HRMS_CUSTOM_FIELD_SECTIONS) @IsOptional() section?: string;
  @ApiPropertyOptional({ type: [String] }) @IsArray() @IsString({ each: true }) @IsOptional() options?: string[];
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isRequired?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isConfidential?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isFilterable?: boolean;
  @ApiPropertyOptional() @IsInt() @Min(0) @IsOptional() sortOrder?: number;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isActive?: boolean;
}

// --- Document & Template DTOs ---

export class UpsertDocumentTemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(40) code?: string;
  @ApiProperty({ enum: HRMS_DOCUMENT_CATEGORIES }) @IsIn(HRMS_DOCUMENT_CATEGORIES) category!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) description?: string;
  @ApiProperty() @IsString() @IsNotEmpty() bodyTemplate!: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() requiresAcknowledgment?: boolean;
  @ApiPropertyOptional() @IsInt() @Min(1) @Max(3650) @IsOptional() defaultExpiryDays?: number | null;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isConfidential?: boolean;
  @ApiPropertyOptional() @IsIn(['ACTIVE', 'ARCHIVED']) @IsOptional() status?: string;
}

export class CreateEmployeeDocumentDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @ApiProperty({ enum: HRMS_DOCUMENT_CATEGORIES }) @IsIn(HRMS_DOCUMENT_CATEGORIES) category!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(600) description?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(80) documentNumber?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() issueDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiryDate?: string;
  @ApiPropertyOptional() @IsInt() @Min(1) @Max(365) @IsOptional() reminderDaysBefore?: number;
  @ApiPropertyOptional({ enum: HRMS_DOCUMENT_VISIBILITIES }) @IsIn(HRMS_DOCUMENT_VISIBILITIES) @IsOptional() visibility?: string;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() isConfidential?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() requiresAcknowledgment?: boolean;
  @ApiPropertyOptional() @IsString() @IsOptional() templateId?: string;
  @ApiPropertyOptional({ type: [String] }) @IsArray() @IsString({ each: true }) @IsOptional() tags?: string[];
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(400) changeNote?: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(120) idempotencyKey?: string;
}

export class GenerateDocumentFromTemplateDto {
  @ApiProperty() @IsString() @IsNotEmpty() templateId!: string;
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(200) title?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() issueDate?: string;
  @ApiPropertyOptional() @IsDateString() @IsOptional() expiryDate?: string;
  @ApiPropertyOptional() @IsObject() @IsOptional() extraVariables?: Record<string, string>;
}

export class AcknowledgeDocumentDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(500) note?: string;
}

// --- Settings DTO ---

export class UpdateHrmsSettingsDto {
  @ApiPropertyOptional() @IsString() @IsOptional() @MaxLength(16) employeeCodePrefix?: string;
  @ApiPropertyOptional() @IsInt() @Min(2) @Max(8) @IsOptional() employeeCodePadding?: number;
  @ApiPropertyOptional() @IsInt() @Min(0) @Max(730) @IsOptional() defaultProbationDays?: number;
  @ApiPropertyOptional({ type: [Number] }) @IsArray() @IsOptional() documentExpiryReminderDays?: number[];
  @ApiPropertyOptional() @IsBoolean() @IsOptional() requireAcknowledgmentContracts?: boolean;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() autoLinkMembersByContact?: boolean;
  @ApiPropertyOptional() @IsObject() @IsOptional() fieldPermissions?: Record<string, unknown>;
  @ApiPropertyOptional() @IsObject() @IsOptional() documentPermissions?: Record<string, unknown>;
  @ApiPropertyOptional() @IsBoolean() @IsOptional() careersPortalEnabled?: boolean;
  @ApiPropertyOptional() @IsInt() @Min(1) @Max(360) @IsOptional() employeeRetentionMonths?: number;
  @ApiPropertyOptional() @IsObject() @IsOptional() workspaceFeatureToggles?: Record<string, boolean>;
  @ApiPropertyOptional() @IsObject() @IsOptional() numberingFormats?: Record<string, unknown>;
  @ApiPropertyOptional() @IsObject() @IsOptional() notificationPreferences?: Record<string, unknown>;
  @ApiPropertyOptional() @IsObject() @IsOptional() approvalWorkflowConfig?: Record<string, unknown>;
  @ApiPropertyOptional() @IsObject() @IsOptional() retentionAndExportPolicy?: Record<string, unknown>;
}
