import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Master Prompt 03, section 7 — link a universal record to a task. */
export class LinkTaskRecordDto {
  @ApiProperty() @IsUUID() recordId!: string;
  @ApiPropertyOptional({ description: 'Make this the primary record (replaces the current primary)' }) @IsOptional() @IsBoolean() isPrimary?: boolean;
  @ApiPropertyOptional({ example: 'Site contact' }) @IsOptional() @IsString() @MaxLength(80) relationshipRole?: string;
}
