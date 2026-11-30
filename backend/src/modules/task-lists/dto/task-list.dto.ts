import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsUUID,
  IsIn,
  IsNumber,
} from 'class-validator';

export class CreateTaskListDto {
  @ApiProperty({ description: 'Task List name', example: 'Current Sprint' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: 'Task List description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Folder UUID containing this list' })
  @IsOptional()
  @IsUUID('4')
  folderId?: string;

  @ApiPropertyOptional({ description: 'Default status UUID for new tasks in this list' })
  @IsOptional()
  @IsUUID('4')
  defaultStatusId?: string;

  @ApiPropertyOptional({
    description: 'Default priority for new tasks in this list',
    enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
  })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  defaultPriority?: string;

  @ApiPropertyOptional({ description: 'List emoji/icon', default: '📋' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional({ description: 'List hex color', default: '#3b82f6' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;
}

export class UpdateTaskListDto {
  @ApiPropertyOptional({ description: 'Task List name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Task List description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Default status UUID' })
  @IsOptional()
  @IsUUID('4')
  defaultStatusId?: string;

  @ApiPropertyOptional({
    description: 'Default priority',
    enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
  })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  defaultPriority?: string;

  @ApiPropertyOptional({ description: 'List emoji/icon' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: 'List hex color' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ description: 'Status', enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: string;
}

export class MoveTaskListDto {
  @ApiPropertyOptional({ description: 'Target Project UUID' })
  @IsOptional()
  @IsUUID('4')
  targetProjectId?: string;

  @ApiPropertyOptional({ description: 'Target Folder UUID (null to move out of folder)' })
  @IsOptional()
  @IsUUID('4')
  targetFolderId?: string | null;
}

export class ReorderTaskListDto {
  @ApiProperty({ description: 'New sort order float index', example: 100.5 })
  @IsNumber()
  sortOrder!: number;
}
