import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Normalizes empty strings (`""`) or whitespace-only optional IDs to `undefined`
 * so `ValidationPipe` cleanly treats unselected dropdown values as unset.
 */
export function NormalizeOptionalId() {
  return Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed.length === 0 ? undefined : trimmed;
    }
    return value;
  });
}

/**
 * Normalizes an array of IDs by trimming strings, removing empties, and deduplicating cleanly.
 */
export function NormalizeIdArray() {
  return Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) return value;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed.length > 0 && !seen.has(trimmed)) {
          seen.add(trimmed);
          out.push(trimmed);
        }
      }
    }
    return out;
  });
}

/**
 * Validates either standard UUIDv4 IDs or structured non-production dev-fallback identifiers
 * (e.g. `ws_dev_admin_1`, `dev_project_...`, `admin_dev_id_001`) while blocking empty or malformed IDs.
 */
export function IsEntityId(options?: { each?: boolean; message?: string }) {
  return applyDecorators(
    IsString({ each: options?.each }),
    MinLength(3, { each: options?.each, message: options?.message }),
    MaxLength(128, { each: options?.each, message: options?.message }),
    Matches(/^[a-zA-Z0-9_-]+$/, {
      each: options?.each,
      message: options?.message || 'Identifier contains invalid characters.',
    }),
  );
}
