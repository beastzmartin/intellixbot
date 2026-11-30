import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  Min,
} from 'class-validator';
import { IsEntityId, NormalizeIdArray, NormalizeOptionalId } from '../../../common/dto/id-validators';

export class CreateDependencyDto {
  @ApiProperty({ description: 'Successor Task ID (dependent task)' })
  @IsEntityId()
  @IsNotEmpty()
  successorTaskId!: string;

  @ApiPropertyOptional({
    description: 'Dependency constraint type',
    enum: ['FINISH_TO_START', 'START_TO_START', 'FINISH_TO_FINISH', 'START_TO_FINISH'],
    default: 'FINISH_TO_START',
  })
  @IsOptional()
  @IsIn(['FINISH_TO_START', 'START_TO_START', 'FINISH_TO_FINISH', 'START_TO_FINISH'])
  dependencyType?: string;

  @ApiPropertyOptional({ description: 'Lag time in minutes', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  lagMinutes?: number;
}

export class UpdateDependencyDto {
  @ApiPropertyOptional({
    enum: ['FINISH_TO_START', 'START_TO_START', 'FINISH_TO_FINISH', 'START_TO_FINISH'],
  })
  @IsOptional()
  @IsIn(['FINISH_TO_START', 'START_TO_START', 'FINISH_TO_FINISH', 'START_TO_FINISH'])
  dependencyType?: string;

  @ApiPropertyOptional({ description: 'Lag time in minutes' })
  @IsOptional()
  @IsInt()
  @Min(0)
  lagMinutes?: number;
}

export class CreateRelationshipDto {
  @ApiProperty({ description: 'Target Task ID' })
  @IsEntityId()
  @IsNotEmpty()
  targetTaskId!: string;

  @ApiPropertyOptional({
    description: 'Relationship type',
    enum: ['RELATED_TO', 'DUPLICATES', 'DUPLICATED_BY', 'RELATES_TO'],
    default: 'RELATED_TO',
  })
  @IsOptional()
  @IsIn(['RELATED_TO', 'DUPLICATES', 'DUPLICATED_BY', 'RELATES_TO'])
  relationshipType?: string;
}

export class WatcherDto {
  @ApiPropertyOptional({ description: 'User ID to add or remove (defaults to current user)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  userId?: string;
}

export class SetWatchersDto {
  @ApiProperty({ type: [String], description: 'Complete watcher User ID list' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  userIds!: string[];
}
