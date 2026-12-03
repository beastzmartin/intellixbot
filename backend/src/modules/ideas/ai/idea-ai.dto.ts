import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IDEA_AI_ACTIONS } from './idea-ai';

export class IdeaAiTranscribeDto {
  @IsOptional() @IsString() @MaxLength(20) language?: string;
}

export class IdeaAiTranscribeJsonDto extends IdeaAiTranscribeDto {
  @IsString() @IsNotEmpty() @MaxLength(36 * 1024 * 1024) audioBase64!: string;
}

class OutputDto {
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
  /** Ask again for a fresh answer instead of a cached one */
  @IsOptional() @IsBoolean() regenerate?: boolean;
}

export class IdeaAiStructureDto extends OutputDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(12_000)
  @Matches(/\S/, { message: 'text must not be blank' })
  text!: string;
}

export class IdeaDraftDto {
  @IsString() @IsNotEmpty() @MaxLength(255) title!: string;
  @IsOptional() @IsString() @MaxLength(20_000) description?: string | null;
  @IsOptional() @IsString() @MaxLength(60) category?: string | null;
}

export class IdeaAiActionDto extends OutputDto {
  @IsIn(IDEA_AI_ACTIONS as unknown as string[]) action!: (typeof IDEA_AI_ACTIONS)[number];
  /** A saved idea the person can see, or… */
  @IsOptional() @IsUUID() ideaId?: string;
  /** …an unsaved draft from the idea form */
  @IsOptional() @ValidateNested() @Type(() => IdeaDraftDto) draft?: IdeaDraftDto;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class IdeaAiSimilarDto {
  @IsOptional() @IsUUID() ideaId?: string;
  @IsOptional() @ValidateNested() @Type(() => IdeaDraftDto) draft?: IdeaDraftDto;
  /** Ask the AI to explain and confirm the matches (costs one request); without it only the free ranking runs */
  @IsOptional() @IsBoolean() explain?: boolean;
}

export class IdeaAiOutputDto extends OutputDto {}

export class IdeaAiProposalDto extends OutputDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class IdeaAiLinkTasksDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true }) taskIds!: string[];
  /** Required for a private idea: its details are now visible through the tasks */
  @IsOptional() @IsBoolean() confirmShare?: boolean;
}
