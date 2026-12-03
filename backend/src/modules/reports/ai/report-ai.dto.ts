import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { INSIGHT_VIEWS } from '../center/report-insights.service';
import { ANALYSIS_DEPTHS } from './report-ai';

export class ReportAiTranscribeDto {
  @IsOptional() @IsString() @MaxLength(20) language?: string;
}

export class ReportAiTranscribeJsonDto extends ReportAiTranscribeDto {
  @IsString() @IsNotEmpty() @MaxLength(36 * 1024 * 1024) audioBase64!: string;
}

export class ReportAiBuildDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  @Matches(/\S/, { message: 'request must not be blank' })
  request!: string;
}

class OutputDto {
  @IsOptional() @IsString() @MaxLength(40) outputLanguage?: string;
  /** Ask again for a fresh answer instead of a cached one */
  @IsOptional() @IsBoolean() regenerate?: boolean;
}

export class ReportAiAnalyzeDto extends OutputDto {
  @IsIn(INSIGHT_VIEWS as unknown as string[]) view!: (typeof INSIGHT_VIEWS)[number];
  /** The report page's own filters; validated by the Report Center's configuration parser */
  @IsObject() config!: Record<string, unknown>;
  @IsIn(ANALYSIS_DEPTHS as unknown as string[]) depth!: (typeof ANALYSIS_DEPTHS)[number];
  @IsOptional() @IsBoolean() compare?: boolean;
  @IsOptional() @IsString() @MaxLength(300) focus?: string;
}

export class ReportAiSavedDto extends OutputDto {
  @IsIn(ANALYSIS_DEPTHS as unknown as string[]) depth!: (typeof ANALYSIS_DEPTHS)[number];
}
