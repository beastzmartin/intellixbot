import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsArray,
  IsUUID,
} from 'class-validator';

export class UpdateCapacityDto {
  @ApiPropertyOptional({ description: 'Target user UUID, or omit for workspace default' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiProperty({ description: 'Daily capacity in minutes', default: 480 })
  @IsInt()
  @Min(60)
  @Max(1440)
  dailyCapacityMinutes!: number;

  @ApiPropertyOptional({ description: 'Active working days (1=Mon..7=Sun)', default: [1, 2, 3, 4, 5] })
  @IsOptional()
  @IsArray()
  workingDays?: number[];

  @ApiPropertyOptional({ description: 'Timezone identifier', default: 'UTC' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Holidays or blackout dates (ISO array)' })
  @IsOptional()
  @IsArray()
  holidays?: string[];
}

export class WorkloadQueryDto {
  @ApiPropertyOptional({ description: 'Start date ISO' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End date ISO' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Department UUID filter' })
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Project UUID filter' })
  @IsOptional()
  @IsString()
  projectId?: string;
}

export class EvaluateAssignmentWorkloadDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  assigneeIds!: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  additionalEstimatedMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  departmentId?: string;
}
