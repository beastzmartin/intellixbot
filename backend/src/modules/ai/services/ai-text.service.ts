import { Injectable } from '@nestjs/common';
import { AiException } from '../core/ai-errors';
import { JsonSchema, checkSchemaDefinition } from '../core/json-schema';
import {
  TARGET_LANGUAGE_PATTERN,
  describeTarget,
  detectLanguage,
  languageInstruction,
  languageName,
} from '../core/language';
import {
  REWRITE_MODES,
  RewriteMode,
  SUMMARY_LENGTHS,
  SummaryLength,
} from '../prompts/prompt-templates';
import { AiActor, AiEngineService, AiResultMeta } from './ai-engine.service';

const SUMMARY_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    summary: { type: 'string', minLength: 1 },
    keyPoints: { type: 'array', items: { type: 'string', minLength: 1 }, maxItems: 12 },
  },
  required: ['summary', 'keyPoints'],
  additionalProperties: false,
};

const TRANSLATION_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    translation: { type: 'string', minLength: 1 },
    sourceLanguage: { type: 'string', minLength: 1, maxLength: 60 },
  },
  required: ['translation', 'sourceLanguage'],
  additionalProperties: false,
};

export interface CommonOptions {
  /** Feature key override so other modules get their own model choice and usage line (default: built-in). */
  feature?: string;
  model?: string | null;
}

/**
 * Reusable text operations on top of the engine. Each works for English, Hindi (Devanagari), Hinglish and other
 * languages: the input language is detected and the model is told to answer in it unless an output language
 * is requested.
 */
@Injectable()
export class AiTextService {
  constructor(private readonly engine: AiEngineService) {}

  async generate(
    actor: AiActor,
    input: {
      instruction: string;
      context?: string | null;
      tone?: string | null;
      format?: string | null;
      outputLanguage?: string | null;
      maxOutputTokens?: number;
    },
    opts: CommonOptions = {},
  ): Promise<{ text: string; meta: AiResultMeta }> {
    const detected = detectLanguage(input.instruction);
    return this.engine.complete({
      actor,
      feature: opts.feature || 'text.generate',
      operation: 'GENERATE',
      template: 'text.generate',
      inputText: `${input.instruction}\n${input.context || ''}`,
      variables: {
        instruction: input.instruction,
        context: input.context || '',
        tone: input.tone || 'professional and clear',
        format: input.format || 'plain text',
        languageInstruction: languageInstruction(detected, this.target(input.outputLanguage)),
      },
      temperature: 0.6,
      maxOutputTokens: input.maxOutputTokens,
      model: opts.model,
    });
  }

  async rewrite(
    actor: AiActor,
    input: {
      text: string;
      mode: RewriteMode;
      tone?: string | null;
      outputLanguage?: string | null;
    },
    opts: CommonOptions = {},
  ): Promise<{ text: string; meta: AiResultMeta }> {
    if (!(input.mode in REWRITE_MODES))
      throw new AiException('AI_INVALID_INPUT', `Unknown rewrite mode "${input.mode}".`);
    const detected = detectLanguage(input.text);
    return this.engine.complete({
      actor,
      feature: opts.feature || 'text.rewrite',
      operation: 'REWRITE',
      template: 'text.rewrite',
      inputText: input.text,
      variables: {
        text: input.text,
        modeInstruction: REWRITE_MODES[input.mode],
        tone: input.tone || 'keep the original tone',
        languageInstruction: languageInstruction(detected, this.target(input.outputLanguage)),
      },
      temperature: input.mode === 'fix_grammar' ? 0 : 0.3,
      model: opts.model,
    });
  }

  async summarize(
    actor: AiActor,
    input: {
      text: string;
      length?: SummaryLength;
      focus?: string | null;
      outputLanguage?: string | null;
    },
    opts: CommonOptions = {},
  ): Promise<{ summary: string; keyPoints: string[]; meta: AiResultMeta }> {
    const length = input.length && input.length in SUMMARY_LENGTHS ? input.length : 'medium';
    const detected = detectLanguage(input.text);
    const r = await this.engine.structured<{ summary: string; keyPoints: string[] }>({
      actor,
      feature: opts.feature || 'text.summarize',
      operation: 'SUMMARIZE',
      template: 'text.summarize',
      inputText: input.text,
      variables: {
        text: input.text,
        lengthInstruction: SUMMARY_LENGTHS[length],
        focus: input.focus || '',
        languageInstruction: languageInstruction(detected, this.target(input.outputLanguage)),
      },
      schema: SUMMARY_SCHEMA,
      schemaName: 'summary',
      temperature: 0.2,
      model: opts.model,
    });
    return {
      summary: r.data.summary.trim(),
      keyPoints: r.data.keyPoints.map((k) => k.trim()).filter(Boolean),
      meta: r.meta,
    };
  }

  async translate(
    actor: AiActor,
    input: { text: string; targetLanguage: string; glossary?: string | null },
    opts: CommonOptions = {},
  ): Promise<{
    translation: string;
    sourceLanguage: string;
    targetLanguage: string;
    meta: AiResultMeta;
  }> {
    const target = this.target(input.targetLanguage);
    if (!target) throw new AiException('AI_INVALID_INPUT', 'Choose a language to translate into.');
    const detected = detectLanguage(input.text);
    const r = await this.engine.structured<{ translation: string; sourceLanguage: string }>({
      actor,
      feature: opts.feature || 'text.translate',
      operation: 'TRANSLATE',
      template: 'text.translate',
      inputText: input.text,
      variables: {
        text: input.text,
        targetLanguage: describeTarget(target),
        sourceHint: detected === 'und' ? 'in an unknown language' : languageName(detected),
        glossary: input.glossary || '',
      },
      schema: TRANSLATION_SCHEMA,
      schemaName: 'translation',
      temperature: 0,
      model: opts.model,
    });
    return {
      translation: r.data.translation.trim(),
      sourceLanguage: r.data.sourceLanguage,
      targetLanguage: describeTarget(target),
      meta: r.meta,
    };
  }

  /** Structured extraction against a caller-supplied schema (validated to the supported subset). */
  async extract<T = unknown>(
    actor: AiActor,
    input: {
      text: string;
      schema: JsonSchema;
      schemaName?: string;
      instructions?: string | null;
      referenceDate?: string | null;
      timezone?: string | null;
      outputLanguage?: string | null;
    },
    opts: CommonOptions = {},
  ): Promise<{ data: T; meta: AiResultMeta }> {
    const problems = checkSchemaDefinition(input.schema);
    if (problems.length)
      throw new AiException(
        'AI_INVALID_INPUT',
        `The schema is not supported: ${problems.slice(0, 5).join('; ')}`,
      );
    if ((input.schema as JsonSchema).type !== 'object')
      throw new AiException('AI_INVALID_INPUT', 'The schema must describe an object.');
    const detected = detectLanguage(input.text);
    return this.engine.structured<T>({
      actor,
      feature: opts.feature || 'text.extract',
      operation: 'EXTRACT',
      template: 'text.extract',
      inputText: input.text,
      variables: {
        text: input.text,
        instructions: input.instructions || 'Extract the fields described by the schema.',
        referenceDate: input.referenceDate || new Date().toISOString().slice(0, 10),
        timezone: input.timezone || 'UTC',
        languageInstruction: languageInstruction(detected, this.target(input.outputLanguage)),
      },
      schema: input.schema,
      schemaName: (input.schemaName || 'extraction').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64),
      temperature: 0,
      model: opts.model,
    });
  }

  private target(lang?: string | null): string | null {
    if (!lang) return null;
    const t = lang.trim();
    if (!TARGET_LANGUAGE_PATTERN.test(t))
      throw new AiException('AI_INVALID_INPUT', 'Unknown language name.');
    return t;
  }
}
