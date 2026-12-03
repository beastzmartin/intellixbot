/**
 * A small, strict JSON Schema subset used for structured AI output. It is the same subset OpenRouter's
 * `json_schema` strict mode accepts, so one schema both guides the model and validates what comes back.
 *
 * Supported keywords: type (string or array of types), properties, required, additionalProperties (boolean),
 * items, enum, const, minLength, maxLength, pattern, format (date, date-time, email, uri — checked), minimum,
 * maximum, minItems, maxItems, description, title, anyOf.
 */

export type JsonSchema = {
  type?: JsonType | JsonType[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: Array<string | number | boolean | null>;
  const?: string | number | boolean | null;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: 'date' | 'date-time' | 'email' | 'uri';
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  description?: string;
  title?: string;
  anyOf?: JsonSchema[];
};
type JsonType = 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';

const KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'pattern',
  'format',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'description',
  'title',
  'anyOf',
]);
const TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const FORMATS = new Set(['date', 'date-time', 'email', 'uri']);

/** Checks that a caller-supplied schema only uses the supported subset and stays small. Returns problems found. */
export function checkSchemaDefinition(
  schema: unknown,
  path = '$',
  depth = 0,
  budget = { nodes: 0 },
): string[] {
  const problems: string[] = [];
  if (++budget.nodes > 400) return [`${path}: schema is too large (more than 400 nodes)`];
  if (depth > 8) return [`${path}: schema is nested too deeply`];
  if (!schema || typeof schema !== 'object' || Array.isArray(schema))
    return [`${path}: must be an object`];
  const s = schema as Record<string, unknown>;
  for (const key of Object.keys(s))
    if (!KEYWORDS.has(key)) problems.push(`${path}: unsupported keyword "${key}"`);
  const types = s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
  for (const t of types)
    if (!TYPES.has(String(t))) problems.push(`${path}: unknown type "${String(t)}"`);
  if (
    s.type === undefined &&
    s.anyOf === undefined &&
    s.enum === undefined &&
    s.const === undefined
  ) {
    problems.push(`${path}: needs a type, enum, const or anyOf`);
  }
  if (s.format !== undefined && !FORMATS.has(String(s.format)))
    problems.push(`${path}: unsupported format "${String(s.format)}"`);
  if (s.pattern !== undefined) {
    try {
      new RegExp(String(s.pattern));
    } catch {
      problems.push(`${path}: invalid pattern`);
    }
  }
  if (s.properties !== undefined) {
    if (!s.properties || typeof s.properties !== 'object')
      problems.push(`${path}.properties: must be an object`);
    else
      for (const [k, v] of Object.entries(s.properties))
        problems.push(...checkSchemaDefinition(v, `${path}.${k}`, depth + 1, budget));
  }
  if (s.required !== undefined) {
    if (!Array.isArray(s.required) || s.required.some((r) => typeof r !== 'string'))
      problems.push(`${path}.required: must be a list of names`);
    else {
      const props = (s.properties || {}) as Record<string, unknown>;
      for (const r of s.required)
        if (!(r in props)) problems.push(`${path}.required: "${r}" is not a property`);
    }
  }
  if (s.items !== undefined)
    problems.push(...checkSchemaDefinition(s.items, `${path}[]`, depth + 1, budget));
  if (s.anyOf !== undefined) {
    if (!Array.isArray(s.anyOf) || s.anyOf.length === 0)
      problems.push(`${path}.anyOf: must be a non-empty list`);
    else
      s.anyOf.forEach((x, i) =>
        problems.push(...checkSchemaDefinition(x, `${path}.anyOf[${i}]`, depth + 1, budget)),
      );
  }
  if (s.enum !== undefined && (!Array.isArray(s.enum) || s.enum.length === 0))
    problems.push(`${path}.enum: must be a non-empty list`);
  return problems;
}

/** Validates a value. Returns a list of problems; an empty list means valid. */
export function validateJson(value: unknown, schema: JsonSchema, path = '$'): string[] {
  const errors: string[] = [];
  if (schema.anyOf) {
    const ok = schema.anyOf.some((alt) => validateJson(value, alt, path).length === 0);
    if (!ok) errors.push(`${path}: does not match any allowed shape`);
    return errors;
  }
  if (schema.const !== undefined && value !== schema.const)
    errors.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.some((e) => e === value)) {
    errors.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
    return errors;
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected ${types.join(' or ')}`);
      return errors;
    }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && [...value].length < schema.minLength)
      errors.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength)
      errors.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value))
      errors.push(`${path}: does not match the expected pattern`);
    if (schema.format && !matchesFormat(value, schema.format))
      errors.push(`${path}: not a valid ${schema.format}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      errors.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum)
      errors.push(`${path}: above ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      errors.push(`${path}: needs at least ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      errors.push(`${path}: allows at most ${schema.maxItems} items`);
    if (schema.items)
      value.forEach((v, i) => errors.push(...validateJson(v, schema.items!, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const r of schema.required || [])
      if (!(r in obj)) errors.push(`${path}.${r}: is required`);
    for (const [k, v] of Object.entries(obj)) {
      const sub = schema.properties?.[k];
      if (sub) errors.push(...validateJson(v, sub, `${path}.${k}`));
      else if (schema.additionalProperties === false) errors.push(`${path}.${k}: is not allowed`);
    }
  }
  return errors.slice(0, 50);
}

function matchesType(value: unknown, type: JsonType): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'array':
      return Array.isArray(value);
    case 'object':
      return !!value && typeof value === 'object' && !Array.isArray(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    default:
      return typeof value === type;
  }
}

function matchesFormat(value: string, format: string): boolean {
  switch (format) {
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
    case 'date-time':
      return (
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
        !Number.isNaN(Date.parse(value))
      );
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    case 'uri':
      try {
        new URL(value);
        return true;
      } catch {
        return false;
      }
    default:
      return true;
  }
}

/**
 * OpenRouter strict mode wants every object closed and every property required. Optional properties are
 * expressed as nullable instead. This converts a friendly schema into that form without changing what it accepts
 * beyond allowing `null` for optional fields.
 */
export function toStrictSchema(schema: JsonSchema): JsonSchema {
  const out: JsonSchema = { ...schema };
  if (schema.anyOf) out.anyOf = schema.anyOf.map(toStrictSchema);
  if (schema.items) out.items = toStrictSchema(schema.items);
  if (schema.properties) {
    const required = new Set(schema.required || []);
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      const strict = toStrictSchema(v);
      out.properties[k] = required.has(k) ? strict : nullable(strict);
    }
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  return out;
}

function nullable(s: JsonSchema): JsonSchema {
  if (s.anyOf) return { ...s, anyOf: [...s.anyOf, { type: 'null' }] };
  if (s.enum)
    return {
      ...s,
      enum: s.enum.includes(null) ? s.enum : [...s.enum, null],
      type: undefined,
    } as JsonSchema;
  if (s.type === undefined) return s;
  const types = Array.isArray(s.type) ? s.type : [s.type];
  return types.includes('null') ? s : { ...s, type: [...types, 'null'] };
}

/** Removes nulls that strict mode put in place of omitted optional fields, so callers see the friendly shape. */
export function stripNullOptionals(value: unknown, schema: JsonSchema): unknown {
  if (Array.isArray(value) && schema.items)
    return value.map((v) => stripNullOptionals(v, schema.items!));
  if (value && typeof value === 'object' && schema.properties) {
    const required = new Set(schema.required || []);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null && !required.has(k)) continue;
      const sub = schema.properties[k];
      out[k] = sub ? stripNullOptionals(v, sub) : v;
    }
    return out;
  }
  return value;
}

/** Pulls the JSON value out of a model reply that may be wrapped in a code fence or prose. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      // fall through
    }
  }
  const start = trimmed.search(/[[{]/);
  if (start >= 0) {
    const open = trimmed[start];
    const close = open === '{' ? '}' : ']';
    const end = trimmed.lastIndexOf(close);
    if (end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
  }
  throw new Error('The reply is not valid JSON');
}
