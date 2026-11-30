import { IsString, IsOptional, Length, IsIn, IsEmail, IsArray } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateWorkspaceDto {
  @ApiPropertyOptional({ example: 'Platform Core Workspace' })
  @IsString()
  @IsOptional()
  @Length(2, 64)
  name?: string;

  @ApiPropertyOptional({ example: 'Updated description for the workspace' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  logoUrl?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  businessName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  industryType?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  country?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  workspaceSize?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsOptional()
  enabledModules?: string[];

  @ApiPropertyOptional()
  @Transform(({ value }) => (typeof value === 'string' && value.trim() === '' ? undefined : value))
  @IsEmail()
  @IsOptional()
  contactEmail?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  contactPhone?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  businessAddress?: string;

  @ApiPropertyOptional({ example: 'RESTRICTED', enum: ['PRIVATE', 'RESTRICTED', 'ORGANIZATION'] })
  @IsString()
  @IsOptional()
  @IsIn(['PRIVATE', 'RESTRICTED', 'ORGANIZATION'])
  visibility?: string;

  @ApiPropertyOptional({ example: '⚡' })
  @IsString()
  @IsOptional()
  icon?: string;

  @ApiPropertyOptional({ example: '#10b981' })
  @IsString()
  @IsOptional()
  color?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  brandName?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  brandColor?: string;

  @ApiPropertyOptional({ example: 'America/New_York' })
  @IsString()
  @IsOptional()
  timezone?: string;

  @ApiPropertyOptional({ example: 'en' })
  @IsString()
  @IsOptional()
  language?: string;

  @ApiPropertyOptional({ example: 'USD' })
  @IsString()
  @IsOptional()
  currency?: string;

  @ApiPropertyOptional({ example: 'YYYY-MM-DD' })
  @IsString()
  @IsOptional()
  dateFormat?: string;

  @ApiPropertyOptional({ example: '12H', enum: ['12H', '24H'] })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsOptional()
  @IsIn(['12H', '24H'])
  timeFormat?: string;

  @ApiPropertyOptional({ description: 'JSON string settings configuration' })
  @IsString()
  @IsOptional()
  settings?: string;
}
