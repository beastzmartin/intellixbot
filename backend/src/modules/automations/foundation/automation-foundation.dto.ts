import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional } from 'class-validator';

export class ValidateAutomationDefinitionDto {
  @ApiProperty({
    description:
      'Automation Studio workflow definition (schema v1). See docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md.',
    type: 'object',
    additionalProperties: true,
  })
  @IsObject()
  definition!: Record<string, unknown>;

  @ApiPropertyOptional({
    enum: ['CONFIGURE', 'PUBLISH'],
    default: 'CONFIGURE',
    description:
      'CONFIGURE checks shape and references; PUBLISH also requires every capability to be available now.',
  })
  @IsOptional()
  @IsIn(['CONFIGURE', 'PUBLISH'])
  mode?: 'CONFIGURE' | 'PUBLISH';

  @ApiPropertyOptional({
    enum: ['STUDIO_V1', 'LEGACY'],
    default: 'STUDIO_V1',
    description:
      'Engine the definition is meant for. LEGACY rejects variables and Studio-only capabilities.',
  })
  @IsOptional()
  @IsIn(['STUDIO_V1', 'LEGACY'])
  engine?: 'STUDIO_V1' | 'LEGACY';
}
