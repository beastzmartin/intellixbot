/**
 * Server-owned AI tools (Groq integration, Part 03).
 *
 * A tool is a read-only function the model may ask the server to run. The model only proposes a name and JSON
 * arguments; the server decides everything else:
 *   - identity (user, workspace, feature, request id) comes from the authenticated execution context, never from
 *     the arguments; argument schemas are closed and cannot name a workspace or a user;
 *   - permissions are checked by code before every execution (not once per conversation, not by prompt wording);
 *   - each tool runs under its own timeout and returns a bounded result, treated as untrusted data by the model;
 *   - there is no shell, SQL, filesystem, HTTP or generic service invocation tool, and no write tool in Part 03.
 */
import type { ChatToolDefinition } from '../openrouter/openrouter.client';
import { checkSchemaDefinition, JsonSchema, validateJson } from './json-schema';

/** Trusted identity of one tool execution; built by the engine from the authenticated actor. */
export interface ToolExecutionContext {
  userId: string;
  workspaceId: string;
  feature: string;
  requestId: string;
  /** Aborted when the agent run's total deadline passes. */
  signal: AbortSignal;
}

export type ToolSensitivity = 'PERSONAL' | 'WORKSPACE' | 'AGGREGATE';

export interface AiToolDefinition<A = Record<string, unknown>> {
  /** `snake_case`, at most 64 characters (provider limit). */
  name: string;
  description: string;
  /** Closed object schema for the arguments. */
  parameters: JsonSchema;
  /** Feature keys (or `group.` prefixes) that may offer this tool. */
  features: string[];
  /** PERSONAL: only the caller's own data; WORKSPACE: records the caller may open; AGGREGATE: figures only. */
  sensitivity: ToolSensitivity;
  /** Per-execution timeout in milliseconds (capped at 10 s). */
  timeoutMs: number;
  /** Largest serialized result in characters; longer results are cut and marked truncated. */
  maxResultChars: number;
  /** Throws (or returns a reason) when the caller may not use the tool right now. Runs before every execution. */
  authorize(ctx: ToolExecutionContext): Promise<string | null>;
  execute(ctx: ToolExecutionContext, args: A): Promise<unknown>;
}

/**
 * A registered tool of any argument shape. Tools differ in their argument types; every call's arguments are
 * validated against that tool's own closed JSON Schema before `execute` runs, so the erased type is safe here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RegisteredTool = AiToolDefinition<any>;

export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;
/** Argument names that would let the model choose an identity; refused in every tool schema. */
const IDENTITY_KEYS =
  /^(workspace|workspaceid|workspace_id|tenant|tenantid|tenant_id|user|userid|user_id|actor|actorid|actor_id|as_user|impersonate)$/i;

/** Problems with a tool definition (checked once, at registration). */
export function checkToolDefinition(t: RegisteredTool): string[] {
  const problems: string[] = [];
  if (!TOOL_NAME_PATTERN.test(t.name)) problems.push(`${t.name}: invalid name`);
  if (!t.description || t.description.length > 1000) problems.push(`${t.name}: description`);
  if (t.parameters.type !== 'object' || t.parameters.additionalProperties !== false)
    problems.push(`${t.name}: parameters must be a closed object`);
  problems.push(...checkSchemaDefinition(t.parameters).map((p) => `${t.name}: ${p}`));
  for (const k of Object.keys(t.parameters.properties || {}))
    if (IDENTITY_KEYS.test(k))
      problems.push(`${t.name}: argument "${k}" would let the model pick an identity`);
  if (!t.features.length) problems.push(`${t.name}: no feature may use it`);
  if (!(t.timeoutMs > 0 && t.timeoutMs <= 10_000)) problems.push(`${t.name}: timeout`);
  if (!(t.maxResultChars > 0 && t.maxResultChars <= 16_000))
    problems.push(`${t.name}: result limit`);
  return problems;
}

export function toolAllowedFor(t: RegisteredTool, feature: string): boolean {
  return t.features.some((f) => f === feature || (f.endsWith('.') && feature.startsWith(f)));
}

export function toChatTool(t: RegisteredTool): ChatToolDefinition {
  return {
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  };
}

export type ToolArgsCheck =
  { ok: true; args: Record<string, unknown> } | { ok: false; error: string };

/** Parses and validates model-proposed arguments against the closed schema. */
export function parseToolArgs(raw: string, schema: JsonSchema): ToolArgsCheck {
  let value: unknown;
  try {
    value = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return { ok: false, error: 'arguments are not valid JSON' };
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { ok: false, error: 'arguments must be a JSON object' };
  const errors = validateJson(value, schema);
  if (errors.length) return { ok: false, error: errors.slice(0, 5).join('; ') };
  return { ok: true, args: value as Record<string, unknown> };
}

/** Serialized, size-bounded tool result. */
export function boundResult(
  value: unknown,
  maxChars: number,
): { text: string; truncated: boolean } {
  let text: string;
  try {
    text = JSON.stringify(value ?? null);
  } catch {
    text = JSON.stringify({ error: 'result could not be serialized' });
  }
  if (text.length <= maxChars) return { text, truncated: false };
  return {
    text: JSON.stringify({ truncated: true, partial: text.slice(0, Math.max(0, maxChars - 60)) }),
    truncated: true,
  };
}

export class ToolTimeoutError extends Error {
  constructor(name: string) {
    super(`The tool ${name} took too long.`);
  }
}

/** Runs a promise with a timeout and the run's abort signal. */
export async function withToolTimeout<T>(
  name: string,
  ms: number,
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  if (signal.aborted) throw new ToolTimeoutError(name);
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      run(),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new ToolTimeoutError(name)), ms);
        onAbort = () => reject(new ToolTimeoutError(name));
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

/** Fixed limits of one agent run (Part 03 starts conservative). */
export const AGENT_LIMITS = {
  maxHops: 3,
  maxToolCallsPerHop: 4,
  maxTotalResultChars: 24_000,
  defaultDeadlineMs: 45_000,
  maxDeadlineMs: 90_000,
};
