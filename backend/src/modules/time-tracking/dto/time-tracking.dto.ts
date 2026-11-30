import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsUUID,
  IsBoolean,
  IsInt,
  IsDateString,
  IsIn,
  Min,
} from 'class-validator';

export class StartTimerDto {
  @ApiProperty({ description: 'Task UUID to track time against', example: 'UUID' })
  @IsUUID('4')
  @IsNotEmpty()
  taskId!: string;

  @ApiPropertyOptional({ description: 'Description of activity being performed' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ description: 'Whether this timer is billable', default: false })
  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;
}

export class StopTimerDto {
  @ApiPropertyOptional({ description: 'Specific active TimeEntry UUID (optional, defaults to users current active timer)' })
  @IsOptional()
  @IsUUID('4')
  timeEntryId?: string;

  @ApiPropertyOptional({ description: 'Task UUID (optional for stopping a specific task timer in multi-timer mode)' })
  @IsOptional()
  @IsUUID('4')
  taskId?: string;

  @ApiPropertyOptional({ description: 'Final description update upon stopping' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class CreateManualTimeEntryDto {
  @ApiProperty({ description: 'Start time of the work (ISO 8601)' })
  @IsDateString()
  startedAt!: string;

  @ApiPropertyOptional({ description: 'End time of the work (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  endedAt?: string;

  @ApiProperty({ description: 'Duration in seconds', example: 3600 })
  @IsInt()
  @Min(1)
  durationSeconds!: number;

  @ApiPropertyOptional({ description: 'Description of work completed' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ description: 'Whether this entry is billable', default: false })
  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;
}

export class UpdateTimeEntryDto {
  @ApiPropertyOptional({ description: 'Updated duration in seconds' })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationSeconds?: number;

  @ApiPropertyOptional({ description: 'Updated start time (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  startedAt?: string;

  @ApiPropertyOptional({ description: 'Updated end time (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  endedAt?: string;

  @ApiPropertyOptional({ description: 'Updated description' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({ description: 'Updated billable flag' })
  @IsOptional()
  @IsBoolean()
  isBillable?: boolean;

  @ApiPropertyOptional({ description: 'Reason for manual edit (recorded in revision history)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  editReason?: string;
}

export class DecideTimeEntryApprovalDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] })
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  rejectionReason?: string;
}
