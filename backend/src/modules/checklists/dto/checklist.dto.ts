import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export const CHECKLIST_PROOF_TYPES = [
  'NO_PROOF',
  'COMMENT',
  'PHOTO',
  'VIDEO',
  'DOCUMENT',
  'FILE',
  'VOICE_NOTE',
  'MULTI',
  'CUSTOM',
] as const;

export class ChecklistProofAttachmentInputDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @ApiProperty()
  @IsNumber()
  sizeBytes!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  storageKey!: string;

  @ApiPropertyOptional({ enum: ['PHOTO', 'VIDEO', 'DOCUMENT', 'VOICE_NOTE', 'FILE'] })
  @IsOptional()
  @IsString()
  mediaType?: string;
}

export class CreateChecklistItemDto {
  @ApiProperty({ description: 'Checklist item title', example: 'Unit test coverage > 90%' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ description: 'Step instructions or guidance notes' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  @ApiPropertyOptional({ description: 'Whether item blocks task completion', default: true })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: 'Assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assignedUserId?: string;

  @ApiPropertyOptional({ description: 'Due date (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approvalRequired?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  proofRequired?: boolean;

  @ApiPropertyOptional({ enum: CHECKLIST_PROOF_TYPES })
  @IsOptional()
  @IsIn(CHECKLIST_PROOF_TYPES as unknown as string[])
  proofType?: string;

  @ApiPropertyOptional({ type: [String], description: 'Multiple proof types allowed for this item' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  proofTypes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  proofPrompt?: string;

  @ApiPropertyOptional({ type: [ChecklistProofAttachmentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChecklistProofAttachmentInputDto)
  attachments?: ChecklistProofAttachmentInputDto[];
}

export class CreateChecklistDto {
  @ApiProperty({ description: 'Checklist title', example: 'Definition of Done' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @ApiPropertyOptional({ description: 'Sort order index', example: 10 })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ type: [CreateChecklistItemDto], description: 'Optional initial items' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChecklistItemDto)
  items?: CreateChecklistItemDto[];
}

export class SubmitChecklistProofDto {
  @ApiPropertyOptional({ enum: CHECKLIST_PROOF_TYPES })
  @IsOptional()
  @IsString()
  proofType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  proofData?: Record<string, any>;

  @ApiPropertyOptional({ type: [ChecklistProofAttachmentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChecklistProofAttachmentInputDto)
  attachments?: ChecklistProofAttachmentInputDto[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  submitForReview?: boolean;
}

export class UpdateChecklistItemDto {
  @ApiPropertyOptional({ description: 'Checklist item title' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ description: 'Instructions / step notes' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string | null;

  @ApiPropertyOptional({ description: 'Whether item is mandatory or optional' })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: 'Completion status' })
  @IsOptional()
  @IsBoolean()
  isCompleted?: boolean;

  @ApiPropertyOptional({ description: 'Assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ description: 'Due date' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approvalRequired?: boolean | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  proofRequired?: boolean | null;

  @ApiPropertyOptional({ enum: CHECKLIST_PROOF_TYPES })
  @IsOptional()
  @IsIn(CHECKLIST_PROOF_TYPES as unknown as string[])
  proofType?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  proofTypes?: string[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  proofPrompt?: string | null;

  @ApiPropertyOptional({ type: [ChecklistProofAttachmentInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChecklistProofAttachmentInputDto)
  attachments?: ChecklistProofAttachmentInputDto[] | null;

  @ApiPropertyOptional({ description: 'Archive / unarchive checklist item safely' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ type: SubmitChecklistProofDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SubmitChecklistProofDto)
  proofSubmission?: SubmitChecklistProofDto;
}

export class UpdateChecklistItemInlineDto extends UpdateChecklistItemDto {
  @ApiPropertyOptional({ description: 'Existing item ID when syncing nested checklist items' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  id?: string;
}

export class UpdateChecklistDto {
  @ApiPropertyOptional({ description: 'Checklist title' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title?: string;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ type: [UpdateChecklistItemInlineDto], description: 'Optional full item sync' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateChecklistItemInlineDto)
  items?: UpdateChecklistItemInlineDto[];
}

export class ReorderChecklistsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsEntityId({ each: true })
  orderedChecklistIds!: string[];
}

export class ReorderChecklistItemsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsEntityId({ each: true })
  orderedItemIds!: string[];
}

export class ReviewChecklistItemDto {
  @ApiProperty({ enum: ['APPROVE', 'REQUEST_CHANGES'] })
  @IsIn(['APPROVE', 'REQUEST_CHANGES'])
  decision!: 'APPROVE' | 'REQUEST_CHANGES';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectionReason?: string;
}
