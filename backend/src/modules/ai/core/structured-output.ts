/**
 * Capability-aware structured output (Groq integration, Part 03).
 *
 * For each model the engine picks the strongest output mode the model is verified for:
 *   1. JSON_SCHEMA  strict constrained decoding (`response_format.json_schema`, strict: true)
 *   2. JSON_OBJECT  JSON object mode; the schema goes into the prompt and the server validates the answer
 *   3. TEXT         the schema is described in the prompt and JSON is extracted from plain text. Only when the
 *                   caller permits it; otherwise the model is skipped as not capable.
 * Whatever the mode, the server validates the answer against the caller's full schema: the provider copy of the
 * schema may drop keywords the provider does not document, but the business schema is never weakened.
 */
import type { AiTransportProvider, ModelCapabilities } from './ai-provider';
import { JsonSchema, toStrictSchema } from './json-schema';

export type OutputStrategy = 'JSON_SCHEMA' | 'JSON_OBJECT' | 'TEXT';

/** Validation-only keywords that Groq's structured-outputs documentation does not list for strict mode. */
const GROQ_STRICT_UNDOCUMENTED = [
  'pattern',
  'format',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
] as const;

export interface ModelOutputSupport {
  provider: AiTransportProvider;
  /** Strict json_schema verified for this model. */
  jsonSchema: boolean;
  /** JSON object mode verified for this model. */
  jsonObject: boolean;
}

/** What a catalog row tells us. Unknown rows (no catalog data) are treated as capable of nothing but text. */
export function outputSupport(
  provider: AiTransportProvider,
  caps: ModelCapabilities | null,
  openRouterParams: string[] | null,
): ModelOutputSupport {
  if (provider === 'OPENROUTER') {
    // An OpenRouter model without catalog data keeps its previous behaviour (json_schema was sent).
    if (!openRouterParams) return { provider, jsonSchema: true, jsonObject: false };
    return {
      provider,
      jsonSchema: openRouterParams.includes('structured_outputs'),
      jsonObject: openRouterParams.includes('response_format'),
    };
  }
  return {
    provider,
    jsonSchema: Boolean(caps?.structuredOutputs),
    jsonObject: Boolean(caps?.jsonObject),
  };
}

/**
 * The mode for one model, or null when the model cannot honour the schema under the caller's rules.
 * JSON object mode and strict decoding both need an object at the root.
 */
export function chooseOutputStrategy(
  schema: JsonSchema,
  support: ModelOutputSupport,
  allowTextExtraction: boolean,
): OutputStrategy | null {
  const objectRoot = schema.type === 'object' && !schema.anyOf;
  if (objectRoot && support.jsonSchema) return 'JSON_SCHEMA';
  if (objectRoot && support.jsonObject) return 'JSON_OBJECT';
  return allowTextExtraction ? 'TEXT' : null;
}

/** Removes keys from a schema tree (provider copy only). */
function without(schema: JsonSchema, keys: readonly string[]): JsonSchema {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (keys.includes(k)) continue;
    out[k] = v;
  }
  const s = out as JsonSchema;
  if (schema.properties) {
    s.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) s.properties[k] = without(v, keys);
  }
  if (schema.items) s.items = without(schema.items, keys);
  if (schema.anyOf) s.anyOf = schema.anyOf.map((x) => without(x, keys));
  return s;
}

/**
 * The schema sent to the provider. OpenRouter keeps the existing strict form. Groq strict mode gets the strict
 * form without the validation keywords its documentation does not list (the server still enforces them all).
 */
export function providerSchema(schema: JsonSchema, provider: AiTransportProvider): JsonSchema {
  const strict = toStrictSchema(schema);
  return provider === 'GROQ' ? without(strict, GROQ_STRICT_UNDOCUMENTED) : strict;
}

/** Keywords of `schema` that the provider copy omits (reported in diagnostics, enforced server-side). */
export function serverOnlyKeywords(schema: JsonSchema, provider: AiTransportProvider): string[] {
  if (provider !== 'GROQ') return [];
  const found = new Set<string>();
  const walk = (s: JsonSchema) => {
    for (const k of GROQ_STRICT_UNDOCUMENTED)
      if ((s as Record<string, unknown>)[k] !== undefined) found.add(k);
    Object.values(s.properties || {}).forEach(walk);
    if (s.items) walk(s.items);
    (s.anyOf || []).forEach(walk);
  };
  walk(schema);
  return [...found].sort();
}

/** A provider answer cut off by the output limit is never accepted, even when it happens to parse. */
export function isTruncated(finishReason: string | null | undefined): boolean {
  return finishReason === 'length' || finishReason === 'max_tokens';
}
