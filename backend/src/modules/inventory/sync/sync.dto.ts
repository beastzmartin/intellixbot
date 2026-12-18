import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { SYNC_COMMAND_TYPES, SYNC_MAX_BATCH } from './sync-commands';

/** One queued offline command. The payload is validated per command type by the gateway. */
export class SyncCommandDto {
  @ApiProperty({ description: 'Stable client-generated id (UUID). Reused unchanged on every retry.' })
  @IsUUID()
  clientCommandId!: string;

  @ApiProperty({ enum: SYNC_COMMAND_TYPES })
  @IsIn(SYNC_COMMAND_TYPES as unknown as string[])
  commandType!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(1000)
  schemaVersion!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  payload!: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'When the person captured it on the device. Stored as an observation only.' })
  @IsOptional()
  @IsISO8601({ strict: true })
  capturedAt?: string;

  @ApiPropertyOptional({ type: [String], description: 'clientCommandIds that must be accepted first' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  dependsOn?: string[];
}

export class SyncBatchDto {
  @ApiProperty({ type: [SyncCommandDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SYNC_MAX_BATCH)
  @ValidateNested({ each: true })
  @Type(() => SyncCommandDto)
  commands!: SyncCommandDto[];
}
