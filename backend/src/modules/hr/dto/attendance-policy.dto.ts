import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { POLICY_SCOPE_TYPES, PolicyScopeType } from '../domain/attendance-policy.domain';

export class CreateAttendancePolicyDto {
  @ApiProperty({ example: 'ENG_HYBRID' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code!: string;

  @ApiProperty({ example: 'Engineering Hybrid Policy' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  name!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ default: '#2563EB' })
  @IsString()
  @IsOptional()
  @MaxLength(24)
  color?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  templateKey?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  rules?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(400)
  changeReason?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveTo?: string;

  @ApiPropertyOptional({ description: 'If true, immediately activates v1 upon creation when conflict-free.' })
  @IsBoolean()
  @IsOptional()
  activateImmediately?: boolean;
}

export class CreatePolicyFromTemplateDto {
  @ApiProperty({ example: 'HYBRID_FLEX' })
  @IsString()
  @IsNotEmpty()
  templateKey!: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  code?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  name?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  activateImmediately?: boolean;
}

export class UpdateAttendancePolicyMetaDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(140)
  name?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(24)
  color?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class CreateAttendancePolicyVersionDto {
  @ApiProperty()
  @IsObject()
  rules!: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(400)
  changeReason?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveFrom?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  scheduledFor?: string | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  activateImmediately?: boolean;
}

export class ActivateAttendancePolicyVersionDto {
  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveFrom?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  scheduledFor?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(400)
  changeReason?: string;
}

export class DuplicateAttendancePolicyDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  code?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  name?: string;
}

export class UpsertPolicyAssignmentDto {
  @ApiProperty({ enum: POLICY_SCOPE_TYPES })
  @IsIn(POLICY_SCOPE_TYPES)
  scopeType!: PolicyScopeType;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  scopeTargetId?: string | null;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  scopeTargetLabel?: string | null;

  @ApiPropertyOptional({ default: 500 })
  @IsInt()
  @Min(1)
  @Max(9999)
  @IsOptional()
  priority?: number;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveFrom?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(300)
  notes?: string;
}

export class UpdateScopePriorityOrderDto {
  @ApiProperty({ isArray: true, enum: POLICY_SCOPE_TYPES })
  @IsArray()
  @IsIn(POLICY_SCOPE_TYPES, { each: true })
  scopePriorityOrder!: PolicyScopeType[];
}

export class CreateAttendancePolicyWaiverDto {
  @ApiProperty()
  @IsUUID()
  @IsNotEmpty()
  employeeId!: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  policyId?: string | null;

  @ApiPropertyOptional({ default: 'RULE_OVERRIDE' })
  @IsString()
  @IsOptional()
  waiverType?: string;

  @ApiProperty()
  @IsObject()
  overrideRules!: Record<string, unknown>;

  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  effectiveTo?: string | null;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  reason!: string;
}

export class SimulateAttendancePolicyDto {
  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  employeeId?: string;

  @ApiProperty({ example: '2026-12-10' })
  @IsDateString()
  date!: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkInAt?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  checkOutAt?: string | null;

  @ApiPropertyOptional({ isArray: true })
  @IsArray()
  @IsOptional()
  breaks?: Array<{
    breakCategory?: string;
    startedAt: string;
    endedAt: string;
    isPaidBreak?: boolean;
  }>;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  method?: string;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  hasValidCoords?: boolean;

  @ApiPropertyOptional()
  @IsNumber()
  @Min(0)
  @IsOptional()
  accuracyMeters?: number | null;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  hasQr?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  hasSelfie?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isHoliday?: boolean;

  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  isWeeklyOff?: boolean;

  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @IsOptional()
  approvedOvertimeMinutes?: number | null;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  proposedPolicyId?: string;

  @ApiPropertyOptional()
  @IsUUID()
  @IsOptional()
  proposedVersionId?: string;

  @ApiPropertyOptional()
  @IsObject()
  @IsOptional()
  proposedRules?: Record<string, unknown>;
}

export class RecalculateUnlockedRangeDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDateString()
  from!: string;

  @ApiProperty({ example: '2026-12-10' })
  @IsDateString()
  to!: string;

  @ApiPropertyOptional({ isArray: true })
  @IsArray()
  @IsOptional()
  employeeIds?: string[];

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  applyCurrentPolicyVersion?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;
}
