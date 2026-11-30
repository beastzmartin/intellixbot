import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsUUID,
  IsIn,
} from 'class-validator';

export class CreateFolderDto {
  @ApiProperty({ description: 'Folder name', example: 'Sprint Planning' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ description: 'Folder description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Parent Folder UUID for nested structure (up to 5 levels)' })
  @IsOptional()
  @IsUUID('4')
  parentFolderId?: string;

  @ApiPropertyOptional({ description: 'Folder emoji/icon', default: '📁' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional({ description: 'Folder hex color', default: '#6366f1' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;
}

export class UpdateFolderDto {
  @ApiPropertyOptional({ description: 'Folder name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ description: 'Folder description' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ description: 'Folder icon' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ description: 'Folder hex color' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ description: 'Folder status', enum: ['ACTIVE', 'ARCHIVED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'ARCHIVED'])
  status?: string;
}

export class MoveFolderDto {
  @ApiPropertyOptional({ description: 'Target Project UUID (leave empty to keep current project)' })
  @IsOptional()
  @IsUUID('4')
  targetProjectId?: string;

  @ApiPropertyOptional({ description: 'Target Parent Folder UUID (null to move to root of project)' })
  @IsOptional()
  @IsUUID('4')
  targetParentFolderId?: string | null;
}
