import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsUUID,
  IsIn,
  IsBoolean,
  IsNumber,
} from 'class-validator';

export class CreateTaskStatusDto {
  @ApiProperty({ description: 'Status display name', example: 'Ready for QA' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiProperty({
    description: 'Semantic status category',
    enum: ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'],
    example: 'ACTIVE',
  })
  @IsIn(['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'])
  category!: 'NOT_STARTED' | 'ACTIVE' | 'DONE' | 'CANCELLED';

  @ApiPropertyOptional({ description: 'Hex color code', example: '#8b5cf6' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Status icon or emoji' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional({ description: 'Optional project-specific override UUID' })
  @IsOptional()
  @IsUUID('4')
  projectId?: string;

  @ApiPropertyOptional({ description: 'Sort order index', example: 45 })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Set as default status for new tasks', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateTaskStatusDto {
  @ApiPropertyOptional({ description: 'Status display name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({
    description: 'Semantic status category',
    enum: ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'])
  category?: 'NOT_STARTED' | 'ACTIVE' | 'DONE' | 'CANCELLED';

  @ApiPropertyOptional({ description: 'Hex color code' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Status icon or emoji' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Set as default status for new tasks' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
