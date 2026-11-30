import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  MaxLength,
  IsArray,
} from 'class-validator';
import { IsEntityId, NormalizeIdArray } from '../../../common/dto/id-validators';

export class CreateLabelDto {
  @ApiProperty({ description: 'Label name', example: 'Frontend' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ description: 'Hex color code', example: '#6366f1' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Description of the label' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class UpdateLabelDto {
  @ApiPropertyOptional({ description: 'Label name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name?: string;

  @ApiPropertyOptional({ description: 'Hex color code' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Description' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class AttachLabelsDto {
  @ApiProperty({ description: 'Array of Label IDs to attach' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  labelIds!: string[];
}
