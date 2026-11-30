import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CreateUnifiedTaskDto } from '../../tasks/dto/task.dto';
import {
  IDEA_CONVERSION_MODES,
  IDEA_PRIORITIES,
  IDEA_REACTIONS,
  IDEA_VISIBILITIES,
} from '../ideas.constants';

export class IdeaFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsIn(IDEA_PRIORITIES as unknown as string[])
  priority?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  tags?: string[];

  @IsOptional()
  @IsIn(IDEA_VISIBILITIES as unknown as string[])
  visibility?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  departmentIds?: string[];

  @IsOptional()
  @IsString()
  departmentId?: string | null;

  @IsOptional()
  @IsString()
  assigneeId?: string | null;

  @IsOptional()
  @IsBoolean()
  assignDepartmentMembers?: boolean;

  @IsOptional()
  @IsString()
  projectId?: string | null;

  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;
}

export class ConversionSettingsDto {
  @IsIn(IDEA_CONVERSION_MODES as unknown as string[])
  mode!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  afterDays?: number;

  @IsOptional()
  @IsDateString()
  at?: string;

  /** Task fields to use when the conversion runs; the idea supplies anything left out */
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateUnifiedTaskDto)
  task?: CreateUnifiedTaskDto;

  /** Required to turn a private idea into a task that others can see */
  @IsOptional()
  @IsBoolean()
  confirmShare?: boolean;
}

export class CreateIdeaDto extends IdeaFieldsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(/\S/, { message: 'title must not be blank' })
  title!: string;

  @IsOptional()
  @IsString()
  stageId?: string;

  @IsOptional()
  @IsString()
  reviewerId?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => ConversionSettingsDto)
  conversion?: ConversionSettingsDto;
}

export class UpdateIdeaDto extends IdeaFieldsDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(/\S/, { message: 'title must not be blank' })
  title?: string;
}

export class IdeaQueryDto {
  @IsOptional()
  @IsIn(['ALL', 'SKETCHPAD', 'OPEN', 'TEAM'])
  space?: string;

  @IsOptional()
  @IsIn(['all', 'mine', 'trending', 'archived', 'rejected'])
  scope?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsString()
  stageId?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsString()
  creatorId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  tag?: string;

  @IsOptional()
  @IsIn(IDEA_PRIORITIES as unknown as string[])
  priority?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  minVotes?: number;

  @IsOptional()
  @IsIn(['CONVERTED', 'NOT_CONVERTED', 'SCHEDULED', 'BLOCKED', 'FAILED'])
  conversion?: string;

  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED'])
  review?: string;

  @IsOptional()
  @IsDateString()
  scheduledFrom?: string;

  @IsOptional()
  @IsDateString()
  scheduledTo?: string;

  @IsOptional()
  @IsIn(['position', 'popular', 'recent', 'created', 'discussed', 'priority', 'title'])
  sort?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class MoveIdeaDto {
  @IsString()
  @IsNotEmpty()
  stageId!: string;

  /** The card that should end up directly above */
  @IsOptional()
  @IsString()
  afterIdeaId?: string;

  /** The card that should end up directly below */
  @IsOptional()
  @IsString()
  beforeIdeaId?: string;
}

export class BulkIdeaDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ideaIds!: string[];

  @IsIn(['MOVE', 'ARCHIVE', 'RESTORE', 'DELETE', 'PRIORITY'])
  action!: 'MOVE' | 'ARCHIVE' | 'RESTORE' | 'DELETE' | 'PRIORITY';

  @IsOptional()
  @IsString()
  stageId?: string;

  @IsOptional()
  @IsIn(IDEA_PRIORITIES as unknown as string[])
  priority?: string;
}

export class CreateStageDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  @Matches(/\S/)
  name!: string;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999)
  wipLimit?: number | null;
}

export class UpdateStageDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  @Matches(/\S/)
  name?: string;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(999)
  wipLimit?: number | null;
}

export class ReorderStagesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  stageIds!: string[];
}

export class IdeaPreferencesDto {
  @IsObject()
  preferences!: Record<string, unknown>;
}

export class CreateIdeaCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  @Matches(/\S/)
  body!: string;

  @IsOptional()
  @IsIn(['COMMENT', 'SUGGESTION'])
  kind?: 'COMMENT' | 'SUGGESTION';

  @IsOptional()
  @IsString()
  parentId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  mentionUserIds?: string[];
}

export class UpdateIdeaCommentDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  @Matches(/\S/)
  body?: string;

  @IsOptional()
  @IsIn(['OPEN', 'ACCEPTED', 'DECLINED'])
  suggestionStatus?: string;
}

export class ToggleIdeaReactionDto {
  /** A comment id, or the idea id itself */
  @IsString()
  @IsNotEmpty()
  targetId!: string;

  @IsIn(IDEA_REACTIONS as unknown as string[])
  emoji!: string;
}

export class SubmitIdeaReviewDto {
  @IsOptional()
  @IsString()
  reviewerId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class IdeaReviewDecisionDto {
  @IsIn(['APPROVE', 'REJECT', 'REQUEST_CHANGES'])
  decision!: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class AssignIdeaReviewerDto {
  @IsOptional()
  @IsString()
  reviewerId?: string | null;
}

export class ConvertIdeaDto {
  @ValidateNested()
  @Type(() => CreateUnifiedTaskDto)
  task!: CreateUnifiedTaskDto;

  @IsOptional()
  @IsBoolean()
  confirmShare?: boolean;
}
