import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DRAFT_FORMATS,
  DRAFT_SECTIONS,
  type DraftFormat,
  MAX_TASKS,
  PRIORITIES,
  RECURRENCE_TYPES,
  TASK_TYPES,
  WEEKDAYS,
} from './ai-task-drafting';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const REF = /^T\d{1,2}$/;

export class AiTaskDraftRequestDto {
  @ApiPropertyOptional({
    description:
      'What to create, typed or from the edited transcript. English, Hindi, Hinglish and other languages.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20_000)
  instruction!: string;
  @IsOptional() @IsUUID() projectId?: string;
  @IsOptional() @IsUUID() departmentId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_TASKS) maxTasks?: number;
  @ApiPropertyOptional({
    description:
      'Language of the drafts, e.g. "English", "Hindi", "Hinglish". Empty: same as the instruction.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  outputLanguage?: string;

  @ApiPropertyOptional({
    enum: DRAFT_FORMATS,
    description: 'quick: short tasks; detailed (default): objectives, deliverables, criteria; sop: step-by-step procedure.',
  })
  @IsOptional()
  @IsIn(DRAFT_FORMATS)
  format?: DraftFormat;
}

export class AiTaskTranscribeDto {
  @IsOptional() @IsString() @MaxLength(20) language?: string;
}

export class AiTaskTranscribeJsonDto extends AiTaskTranscribeDto {
  @IsString() @IsNotEmpty() @MaxLength(36 * 1024 * 1024) audioBase64!: string;
}

class DraftSubtaskDto {
  @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @IsOptional() @IsUUID() assigneeId?: string | null;
  @IsOptional() @Matches(DATE) dueDate?: string | null;
  @IsIn(PRIORITIES as unknown as string[]) priority!: string;
}

class DraftRecurrenceDto {
  @IsIn(RECURRENCE_TYPES as unknown as string[]) type!: (typeof RECURRENCE_TYPES)[number];
  @IsInt() @Min(1) @Max(365) interval!: number;
  @IsArray()
  @ArrayMaxSize(7)
  @IsIn(WEEKDAYS as unknown as string[], { each: true })
  daysOfWeek!: string[];
  @IsOptional() @IsInt() @Min(1) @Max(31) dayOfMonth!: number | null;
  @IsOptional() @Matches(DATE) endDate!: string | null;
  @IsOptional() @IsInt() @Min(1) @Max(500) count!: number | null;
}

class DraftFieldValueDto {
  @IsUUID() customFieldId!: string;
  @IsString() @MaxLength(2000) value!: string;
}

class DraftProofDto {
  @IsOptional() @IsBoolean() photo?: boolean;
  @IsOptional() @IsBoolean() beforeAfter?: boolean;
  @IsOptional() @IsBoolean() location?: boolean;
  @IsOptional() @IsBoolean() signature?: boolean;
  @IsOptional() @IsBoolean() note?: boolean;
  @IsOptional() @IsBoolean() approval?: boolean;
}

class DraftWarningDto {
  @IsOptional() @IsString() @MaxLength(80) field!: string;
  @IsOptional() @IsString() @MaxLength(60) code!: string;
  @IsOptional() @IsString() @MaxLength(500) message!: string;
  @IsOptional() @IsIn(['error', 'warning', 'info']) severity!: 'error' | 'warning' | 'info';
}

/** A draft as the person reviewed and edited it. Every id is checked again on the server. */
export class AiTaskDraftDto {
  @Matches(REF) ref!: string;
  @IsString() @MaxLength(255) title!: string;
  @IsString() @MaxLength(8000) description!: string;
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  objectives!: string[];
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  deliverables!: string[];
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  acceptanceCriteria!: string[];
  @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) assigneeIds!: string[];
  @IsOptional() @IsUUID() projectId!: string | null;
  @IsOptional() @IsUUID() departmentId!: string | null;
  @IsIn(PRIORITIES as unknown as string[]) priority!: string;
  @IsIn(TASK_TYPES as unknown as string[]) taskType!: string;
  @IsOptional() @Matches(DATE) startDate!: string | null;
  @IsOptional() @Matches(DATE) dueDate!: string | null;
  @IsOptional() @Matches(TIME) dueTime!: string | null;
  @IsOptional() @IsInt() @Min(5) @Max(10080) estimatedMinutes!: number | null;
  @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true }) labelIds!: string[];
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  @MaxLength(30, { each: true })
  newTags!: string[];
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  checklist!: string[];
  @IsArray()
  @ArrayMaxSize(15)
  @ValidateNested({ each: true })
  @Type(() => DraftSubtaskDto)
  subtasks!: DraftSubtaskDto[];
  @IsArray() @ArrayMaxSize(5) @Matches(REF, { each: true }) dependsOn!: string[];
  @IsOptional()
  @ValidateNested()
  @Type(() => DraftRecurrenceDto)
  recurrence!: DraftRecurrenceDto | null;
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DraftFieldValueDto)
  customFieldValues!: DraftFieldValueDto[];
  /** Completion requirements; validated again when the task is created. */
  @IsOptional()
  @ValidateNested()
  @Type(() => DraftProofDto)
  proof?: DraftProofDto | null;
  /** Accepted and ignored: the server recomputes warnings. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DraftWarningDto)
  warnings?: DraftWarningDto[];
}

export class AiTaskRegenerateDto {
  @IsString() @IsNotEmpty() @MaxLength(20_000) instruction!: string;
  @ValidateNested() @Type(() => AiTaskDraftDto) draft!: AiTaskDraftDto;
  @IsArray()
  @ArrayMinSize(1)
  @IsIn(DRAFT_SECTIONS as unknown as string[], { each: true })
  sections!: Array<(typeof DRAFT_SECTIONS)[number]>;
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
  @IsOptional() @IsString() @MaxLength(500) feedback?: string;
}

export class AiTaskAssistDto {
  @IsIn(['improve', 'expand', 'shorten', 'fix_grammar', 'translate', 'checklist', 'subtasks'])
  action!:
    'improve' | 'expand' | 'shorten' | 'fix_grammar' | 'translate' | 'checklist' | 'subtasks';
  @IsOptional() @IsString() @MaxLength(8000) text?: string;
  @IsOptional() @IsString() @MaxLength(255) title?: string;
  @IsOptional() @IsString() @MaxLength(8000) description?: string;
  @IsOptional() @IsString() @MaxLength(40) targetLanguage?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  existing?: string[];
}

export class AiTaskDraftsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TASKS)
  @ValidateNested({ each: true })
  @Type(() => AiTaskDraftDto)
  drafts!: AiTaskDraftDto[];
}

export class AiTaskCreateDto extends AiTaskDraftsDto {
  @ApiPropertyOptional({
    description:
      'Same key on a retry: tasks already created are returned instead of created twice.',
  })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/)
  idempotencyKey!: string;
  @IsOptional() @IsUUID() aiRequestId?: string;
}
