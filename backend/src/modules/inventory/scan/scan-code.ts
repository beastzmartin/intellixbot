/**
 * Master Prompt 05 — universal scanner, step 1 and 2 (raw capture → validation → normalisation).
 *
 * Every scanned value is untrusted. This module is pure: it never touches the database or the
 * network. It turns raw text into a typed candidate the resolver can look up inside the active
 * workspace. A URL is never fetched or opened; only the app's own label payloads and plain codes
 * are interpreted.
 */

export const SCAN_MAX_LENGTH = 256;

export type ParsedScan =
  | { kind: 'INVALID'; reason: 'EMPTY' | 'TOO_LONG' | 'CONTROL_CHARACTERS' | 'MALFORMED_LABEL' }
  | { kind: 'EXTERNAL_URL'; host: string | null }
  | { kind: 'LABEL'; labelType: 'INV_ITEM' | 'INV_VAR' | 'LOC'; workspaceId: string | null; id: string; variantId: string | null; code: string | null }
  | { kind: 'DOCUMENT_REFERENCE'; prefix: string; reference: string }
  | { kind: 'CODE'; raw: string; upper: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Control characters other than the GS separator (0x1D) used by GS1 barcodes, which is stripped.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001C\u001E\u001F\u007F]/;
// eslint-disable-next-line no-control-regex
const GS = /\u001D/g;
// Anything with "scheme://" or a well-known link/payload scheme. Plain codes such as "A:12" stay codes.
const URL_SCHEME = /^([a-z][a-z0-9+.-]{1,20}:\/\/|(https?|ftp|file|data|javascript|vbscript|mailto|tel|sms|smsto|intent|market|wifi|geo|whatsapp|upi):)/i;

/** Prefixes of document references the server issues (inventory transactions, transfers, material requests). */
export const DOCUMENT_PREFIXES = ['OPN', 'RCV', 'ISS', 'RET', 'ADJ', 'CND', 'TRD', 'TRR', 'TRB', 'REV', 'MIS', 'MHO', 'MCN', 'MRT', 'TRF', 'RSV', 'MR'];
const DOC_REF = new RegExp(`^(${DOCUMENT_PREFIXES.join('|')})-[A-Z0-9-]{1,40}$`);

export function parseScan(input: unknown): ParsedScan {
  const raw = typeof input === 'string' ? input : '';
  // Keyboard-wedge scanners often append CR/LF or tabs; trim them as whitespace.
  const trimmed = raw.replace(GS, '').trim();
  if (!trimmed) return { kind: 'INVALID', reason: 'EMPTY' };
  if (trimmed.length > SCAN_MAX_LENGTH) return { kind: 'INVALID', reason: 'TOO_LONG' };
  if (CONTROL.test(trimmed)) return { kind: 'INVALID', reason: 'CONTROL_CHARACTERS' };

  if (trimmed.startsWith('{')) return parseLabel(trimmed);

  if (URL_SCHEME.test(trimmed)) {
    let host: string | null = null;
    try {
      host = new URL(trimmed).host || null;
    } catch {
      host = null;
    }
    // Never fetched, never opened: the client may only show it as text after an explicit choice.
    return { kind: 'EXTERNAL_URL', host };
  }

  const upper = trimmed.toUpperCase().replace(/\s+/g, '');
  if (DOC_REF.test(upper)) return { kind: 'DOCUMENT_REFERENCE', prefix: upper.split('-')[0], reference: upper };
  return { kind: 'CODE', raw: trimmed, upper };
}

function parseLabel(text: string): ParsedScan {
  let obj: any;
  try {
    obj = JSON.parse(text);
  } catch {
    return { kind: 'INVALID', reason: 'MALFORMED_LABEL' };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || obj.v !== 1) return { kind: 'INVALID', reason: 'MALFORMED_LABEL' };
  const t = obj.t;
  if (t !== 'INV_ITEM' && t !== 'INV_VAR' && t !== 'LOC') return { kind: 'INVALID', reason: 'MALFORMED_LABEL' };
  const id = t === 'LOC' ? obj.locationId : obj.itemId;
  if (typeof id !== 'string' || !UUID.test(id)) return { kind: 'INVALID', reason: 'MALFORMED_LABEL' };
  const variantId = t === 'INV_VAR' ? obj.variantId : null;
  if (t === 'INV_VAR' && (typeof variantId !== 'string' || !UUID.test(variantId))) return { kind: 'INVALID', reason: 'MALFORMED_LABEL' };
  const ws = typeof obj.ws === 'string' && UUID.test(obj.ws) ? obj.ws : null;
  const code = typeof obj.code === 'string' && obj.code.length <= 80 ? obj.code : null;
  return { kind: 'LABEL', labelType: t, workspaceId: ws, id, variantId, code };
}

/** Label payload for a location (bins, racks, warehouses). Opaque ids only: no names, costs or people. */
export function locationLabelPayload(workspaceId: string, locationId: string, code: string) {
  return { v: 1, t: 'LOC', ws: workspaceId, locationId, code };
}
