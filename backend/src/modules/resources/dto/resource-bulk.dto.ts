import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class ValidateBulkImportDto {
  @ApiProperty({ description: 'Mapping of source spreadsheet column header -> target field key' })
  @IsObject()
  mapping!: Record<string, string>;

  @ApiPropertyOptional({ enum: ['FAIL', 'SKIP', 'UPDATE'] })
  @IsOptional()
  @IsIn(['FAIL', 'SKIP', 'UPDATE'])
  duplicatePolicy?: 'FAIL' | 'SKIP' | 'UPDATE';

  @ApiPropertyOptional({ description: 'Automatically rollback created rows if any row fails during execution' })
  @IsOptional()
  @IsBoolean()
  rollbackOnFailure?: boolean;
}

export class ExecuteBulkImportDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;

  @ApiPropertyOptional({ description: 'Execute immediately inline inside request when small (<= 500 rows) vs background queue' })
  @IsOptional()
  @IsBoolean()
  executeImmediately?: boolean;
}
