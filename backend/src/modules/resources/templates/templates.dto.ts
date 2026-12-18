import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class TemplatePreviewDto {
  @ApiPropertyOptional({ type: [String], description: 'Component keys to install; omit for all. Dependencies are added automatically.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(400)
  @IsString({ each: true })
  @MaxLength(90, { each: true })
  components?: string[];

  @ApiPropertyOptional({ description: 'Decisions for conflicting components: { componentKey: REUSE | CREATE | SKIP }' })
  @IsOptional()
  @IsObject()
  decisions?: Record<string, 'REUSE' | 'CREATE' | 'SKIP'>;
}

export class TemplateInstallDto extends TemplatePreviewDto {
  @ApiProperty() @IsString() @Matches(/^[A-Za-z0-9._:-]{8,120}$/) idempotencyKey!: string;
  @ApiProperty({ description: 'planHash returned by the preview; a changed workspace makes the install stale' })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  previewHash!: string;
}
