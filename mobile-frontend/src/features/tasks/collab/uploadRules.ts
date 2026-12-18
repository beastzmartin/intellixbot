/**
 * Client-side upload checks (repo unit 10). They mirror the server so the
 * person hears about a refused file before any bytes are sent; the server
 * still decides (platform-storage.service.ts validateFilePolicy can also apply
 * a provider's `allowedFileTypes` and a smaller `maxUploadSizeMb`, which the
 * app cannot read, so a 400 from the server is still shown as a field error).
 *
 * Sources:
 *  - tasks.controller.ts uploadTaskAttachmentFile: multer limit 25 MB, field "file".
 *  - tasks.service.ts maxAttachmentBytes: 25 MB (ATTACHMENT_TOO_LARGE), EMPTY_UPLOAD_FILE.
 *  - files.controller.ts uploadWorkspaceFile: multer limit 50 MB.
 *  - platform-storage.service.ts BLOCKED_EXTENSIONS (DISALLOWED_FILE_TYPE).
 */

import type {PickedFile} from '../../../infrastructure/files/filePicker';

export const TASK_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const WORKSPACE_FILE_MAX_BYTES = 50 * 1024 * 1024;
export const BLOCKED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.exe', '.dll', '.sys', '.drv', '.ocx', '.cpl',
  '.bat', '.cmd', '.com', '.scr', '.pif', '.msi', '.msp', '.mst',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.wsf', '.wsh', '.hta',
  '.jar', '.jnlp', '.reg', '.inf', '.lnk', '.scf', '.url',
  '.sh', '.bash', '.zsh', '.csh', '.ksh', '.fish',
  '.bin', '.run', '.appimage', '.deb', '.rpm', '.dmg', '.pkg', '.app',
  '.so', '.dylib', '.elf', '.out',
  '.html', '.htm', '.xhtml', '.shtml', '.mhtml', '.svg', '.svgz',
  '.xml', '.xsl', '.xslt', '.dtd', '.xsd',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.php', '.php3', '.php4', '.php5', '.phtml', '.phar',
  '.asp', '.aspx', '.jsp', '.jspx', '.cfm', '.cgi', '.pl', '.py', '.rb',
  '.swf', '.wasm',
]);

const BLOCKED_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/svg+xml',
  'application/xml',
  'text/xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
]);

/** A MIME type the transport can label the part with: `type/subtype`, no parameters or spaces. */
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

export type UploadIssueCode = 'EMPTY_UPLOAD_FILE' | 'ATTACHMENT_TOO_LARGE' | 'DISALLOWED_FILE_TYPE' | 'INVALID_MIME_TYPE' | 'INVALID_FILE_NAME';

export interface UploadIssue {
  code: UploadIssueCode;
  message: string;
}

export function fileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function validateUpload(file: Pick<PickedFile, 'name' | 'mimeType' | 'sizeBytes'>, maxBytes: number = TASK_ATTACHMENT_MAX_BYTES): UploadIssue | null {
  const name = file.name.trim();
  if (name === '' || name.length > 255 || name.includes('\u0000')) {
    return {code: 'INVALID_FILE_NAME', message: 'This file has no usable name.'};
  }
  if (!Number.isFinite(file.sizeBytes) || file.sizeBytes <= 0) {
    return {code: 'EMPTY_UPLOAD_FILE', message: 'This file is empty.'};
  }
  if (file.sizeBytes > maxBytes) {
    return {code: 'ATTACHMENT_TOO_LARGE', message: `Files can be at most ${formatBytes(maxBytes)}. This one is ${formatBytes(file.sizeBytes)}.`};
  }
  const ext = fileExtension(name);
  const parts = name.toLowerCase().split('.');
  const hasBlockedInnerExt =
    parts.length >= 3 && parts.slice(1, -1).some(p => BLOCKED_EXTENSIONS.has(`.${p}`));
  if (BLOCKED_EXTENSIONS.has(ext) || hasBlockedInnerExt) {
    return {code: 'DISALLOWED_FILE_TYPE', message: `${ext || name} files are blocked for security reasons.`};
  }
  const normMime = (file.mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (!MIME_RE.test(normMime)) {
    return {code: 'INVALID_MIME_TYPE', message: 'This file type could not be recognised.'};
  }
  if (BLOCKED_MIMES.has(normMime) || normMime.includes('svg') || normMime.includes('html')) {
    return {code: 'DISALLOWED_FILE_TYPE', message: `${normMime} files are blocked for security reasons.`};
  }
  return null;
}

// ---------------------------------------------------------------- preview

/** What the app can show without a native file module (no bytes written to disk). */
export type PreviewKind = 'image' | 'text' | 'none';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp']);
const TEXT_TYPES = new Set(['text/plain', 'text/csv', 'text/markdown', 'application/json']);
export const TEXT_PREVIEW_MAX_BYTES = 256 * 1024;

export function previewKind(mimeType: string, sizeBytes: number): PreviewKind {
  const base = (mimeType.split(';')[0] ?? '').trim().toLowerCase();
  if (IMAGE_TYPES.has(base)) {
    return 'image';
  }
  if (TEXT_TYPES.has(base) && sizeBytes <= TEXT_PREVIEW_MAX_BYTES) {
    return 'text';
  }
  return 'none';
}

/** The response content type must be the attachment's own type (server sets it from the stored row). */
export function responseTypeMatches(expectedMime: string, contentType: string | null): boolean {
  if (contentType == null) {
    return false;
  }
  const a = (expectedMime.split(';')[0] ?? '').trim().toLowerCase();
  const b = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return a !== '' && a === b;
}
