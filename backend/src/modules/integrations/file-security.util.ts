import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import type { Response } from 'express';

export const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_PRESIGNED_TTL_SECONDS = 900;
export const MIN_PRESIGNED_TTL_SECONDS = 30;

/**
 * File extensions that carry executable code, scripting, or active web markup and must
 * never be uploaded or served inline on the application origin.
 */
export const BLOCKED_DANGEROUS_EXTENSIONS = new Set<string>([
  // Native & Windows executables / installers / scripts
  '.exe', '.dll', '.sys', '.drv', '.ocx', '.cpl',
  '.bat', '.cmd', '.com', '.scr', '.pif', '.msi', '.msp', '.mst',
  '.ps1', '.psm1', '.psd1', '.vbs', '.vbe', '.wsf', '.wsh', '.hta',
  '.jar', '.jnlp', '.reg', '.inf', '.lnk', '.scf', '.url',
  // Unix / macOS executables & shell scripts
  '.sh', '.bash', '.zsh', '.csh', '.ksh', '.fish',
  '.bin', '.run', '.appimage', '.deb', '.rpm', '.dmg', '.pkg', '.app',
  '.so', '.dylib', '.elf', '.out',
  // Active web markup, vectors, client/server scripts & templates
  '.html', '.htm', '.xhtml', '.shtml', '.mhtml', '.svg', '.svgz',
  '.xml', '.xsl', '.xslt', '.dtd', '.xsd',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx',
  '.php', '.php3', '.php4', '.php5', '.phtml', '.phar',
  '.asp', '.aspx', '.jsp', '.jspx', '.cfm', '.cgi', '.pl', '.py', '.rb',
  '.swf', '.wasm',
]);

/**
 * MIME types that pose active content execution risks (XSS, XXE, script execution)
 * or represent executable binaries.
 */
export const BLOCKED_DANGEROUS_MIME_TYPES = new Set<string>([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/svg+xml',
  'application/xml',
  'text/xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'application/ecmascript',
  'text/ecmascript',
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/vnd.microsoft.portable-executable',
  'application/x-dosexec',
  'application/x-executable',
  'application/x-sharedlib',
  'application/x-mach-binary',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-csh',
  'application/x-bat',
  'application/x-msi',
  'application/x-ms-shortcut',
  'application/hta',
  'application/x-httpd-php',
  'text/x-php',
  'application/x-python-code',
  'text/x-python',
  'application/java-archive',
  'application/x-shockwave-flash',
  'application/wasm',
]);

/**
 * Confidential module asset types that may never be cross-linked into tasks,
 * checklists, or generic project attachments via storageKey/assetId reuse.
 */
export const FORBIDDEN_TASK_LINK_ENTITY_TYPES = new Set<string>([
  'EMPLOYEE_DOCUMENT',
  'HRMS_DOCUMENT',
  'HRMS_PAYSLIP',
  'HRMS_PAYROLL_RECEIPT',
  'HRMS_CANDIDATE_RESUME',
  'HRMS_GRIEVANCE_ATTACHMENT',
  'HRMS_TAX_DECLARATION_PROOF',
  'HRMS_PROFILE_CORRECTION_PROOF',
  'HRMS_EXPENSE_RECEIPT',
  'HRMS_ASSET_DOCUMENT',
  'HRMS_OFFBOARDING_DOCUMENT',
  'ATTENDANCE_SELFIE',
  'PAYMENT_PROOF',
  'PAYMENT_QR',
  'REPORT_FILE',
  'DATA_EXPORT',
  'RESOURCE_IMPORT_FILE',
  'USER_AVATAR',
  'WORKSPACE_LOGO',
  'CLIENT_PORTAL_FILE',
]);

export const SAFE_INLINE_IMAGE_MIMES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/x-icon',
]);

export const SAFE_INLINE_MEDIA_MIMES = new Set<string>([
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

export const SAFE_INLINE_TEXT_MIMES = new Set<string>([
  'text/plain',
  'text/csv',
  'application/json',
  'text/markdown',
]);

const EXTENSION_CANONICAL_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
  '.rtf': 'application/rtf',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
};

const RASTER_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico']);
const AUDIO_VIDEO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.aac', '.m4a', '.webm', '.mp4', '.mov', '.avi']);
const OOXML_OR_ZIP_EXTS = new Set(['.zip', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp']);
const LEGACY_OLE2_EXTS = new Set(['.doc', '.xls', '.ppt']);
const TEXT_EXTS = new Set(['.txt', '.log', '.md', '.csv', '.json']);

export type SignatureCategory =
  | 'executable'
  | 'active_markup'
  | 'image'
  | 'pdf'
  | 'zip'
  | 'ole2'
  | 'rtf'
  | 'audio'
  | 'video'
  | 'text'
  | 'unknown';

export interface DetectedFileSignature {
  category: SignatureCategory;
  detectedMime: string | null;
  reason?: string;
}

export interface InspectUploadInput {
  originalFileName: string;
  mimeType?: string | null;
  buffer?: Buffer;
  contentBase64?: string;
  maxBytes?: number;
  allowedExtensions?: ReadonlySet<string>;
  requireImage?: boolean;
  strictExtensionMatch?: boolean;
}

export interface ValidatedUploadResult {
  cleanFileName: string;
  extension: string;
  buffer: Buffer;
  sizeBytes: number;
  verifiedMimeType: string;
  signature: DetectedFileSignature;
}

export function normalizeMimeType(mimeType?: string | null): string {
  return String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

export function sanitizeOriginalFilename(rawName?: string | null, fallback = 'file'): string {
  const base = path.posix
    .basename(String(rawName || fallback).replace(/\\/g, '/'))
    // Strip control chars and dangerous characters
    .replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_')
    .trim()
    .replace(/^\.+/, '');
  const trimmed = base.slice(0, 180);
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    return fallback;
  }
  return trimmed;
}

export function isDangerousMimeType(mimeType?: string | null): boolean {
  const normalized = normalizeMimeType(mimeType);
  if (!normalized) return false;
  if (BLOCKED_DANGEROUS_MIME_TYPES.has(normalized)) return true;
  if (normalized.includes('svg') || normalized.includes('html')) return true;
  if (
    normalized.includes('xml') &&
    !normalized.startsWith('application/vnd.openxmlformats-officedocument.') &&
    !normalized.startsWith('application/vnd.oasis.opendocument.')
  ) {
    return true;
  }
  if (normalized.startsWith('application/x-ms')) return true;
  return false;
}

export function isBlockedFilename(fileName?: string | null): boolean {
  const clean = sanitizeOriginalFilename(fileName, '');
  if (!clean) return false;
  const ext = path.posix.extname(clean).toLowerCase();
  if (ext && BLOCKED_DANGEROUS_EXTENSIONS.has(ext)) {
    return true;
  }
  // Guard hidden double extensions such as "payload.svg.png" only if final ext isn't verified;
  // check the terminal extension + suspicious ".svg." / ".html." / ".exe." right before final ext
  const parts = clean.toLowerCase().split('.');
  if (parts.length >= 3) {
    for (let i = 1; i < parts.length - 1; i++) {
      const innerExt = `.${parts[i]}`;
      if (BLOCKED_DANGEROUS_EXTENSIONS.has(innerExt)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Decodes either an explicit Buffer or a strict Base64 / data-URL string.
 */
export function decodeUploadBufferStrict(
  buffer?: Buffer,
  contentBase64?: string,
): { buffer: Buffer; dataUrlMime?: string } {
  if (buffer !== undefined) {
    if (!Buffer.isBuffer(buffer)) {
      throw new BadRequestException({
        code: 'INVALID_UPLOAD_BUFFER',
        message: 'Uploaded binary buffer is invalid.',
      });
    }
    return { buffer };
  }

  if (typeof contentBase64 !== 'string') {
    throw new BadRequestException({
      code: 'MISSING_UPLOAD_CONTENT',
      message: 'File content is required.',
    });
  }

  let dataUrlMime: string | undefined;
  let payload = contentBase64.trim();
  if (payload.startsWith('data:')) {
    const match = /^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.*)$/is.exec(payload);
    if (!match) {
      throw new BadRequestException({
        code: 'INVALID_BASE64_PAYLOAD',
        message: 'Malformed data URL upload payload.',
      });
    }
    dataUrlMime = match[1] ? normalizeMimeType(match[1]) : undefined;
    payload = match[2];
  }

  const compact = payload.replace(/\s+/g, '');
  if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new BadRequestException({
      code: 'INVALID_BASE64_PAYLOAD',
      message: 'Uploaded contentBase64 is not valid base64 data.',
    });
  }

  return {
    buffer: Buffer.from(compact, 'base64'),
    dataUrlMime,
  };
}

function isMostlyPrintableUtf8(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.byteLength, 4096));
  if (sample.includes(0)) return false;
  const text = sample.toString('utf8');
  if (text.includes('\uFFFD')) return false;
  let controlCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      controlCount++;
    }
  }
  return controlCount === 0;
}

function hasPdfHeader(buffer: Buffer): boolean {
  if (buffer.byteLength < 5) return false;
  const head = buffer.subarray(0, Math.min(buffer.byteLength, 1024));
  const idx = head.indexOf('%PDF-');
  if (idx === -1) return false;
  // Only allow leading BOM / whitespace before %PDF-
  for (let i = 0; i < idx; i++) {
    const b = head[i];
    const isBom = i < 3 && (b === 0xef || b === 0xbb || b === 0xbf);
    const isWs = b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d;
    if (!isBom && !isWs) return false;
  }
  return true;
}

function looksLikeActiveMarkup(sampleText: string): string | null {
  const trimmed = sampleText.replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) {
    return 'HTML markup detected inside upload payload';
  }
  if (trimmed.startsWith('<svg') || /<svg[\s>]/i.test(trimmed)) {
    return 'SVG active markup detected inside upload payload';
  }
  if (trimmed.startsWith('<?xml') || trimmed.startsWith('<?php') || trimmed.startsWith('<%')) {
    return 'XML/server-script header detected inside upload payload';
  }
  if (/<script[\s>]/i.test(trimmed) || /<(iframe|object|embed|foreignobject)[\s>]/i.test(trimmed)) {
    return 'Active script or embed markup detected inside upload payload';
  }
  if (/<[a-z][a-z0-9:_-]*[^>]*\son(load|error|click|mouseover)\s*=/i.test(trimmed)) {
    return 'Inline DOM event handler markup detected inside upload payload';
  }
  return null;
}

/**
 * Inspects leading bytes / magic numbers to determine actual content category and MIME.
 */
export function detectFileSignature(buffer: Buffer): DetectedFileSignature {
  if (!buffer || buffer.byteLength === 0) {
    return { category: 'unknown', detectedMime: null, reason: 'Empty buffer' };
  }

  // 1. Native executables & script shebangs
  if (
    buffer.byteLength >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return { category: 'executable', detectedMime: 'application/x-executable', reason: 'ELF binary detected' };
  }

  if (buffer.byteLength >= 4) {
    const u32 = buffer.readUInt32BE(0);
    if (
      u32 === 0xfeedface ||
      u32 === 0xfeedfacf ||
      u32 === 0xcefaedfe ||
      u32 === 0xcffaedfe ||
      u32 === 0xcafebabe
    ) {
      return { category: 'executable', detectedMime: 'application/x-mach-binary', reason: 'Mach-O/Java binary detected' };
    }
  }

  if (buffer.byteLength >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    // Distinguish genuine DOS/PE MZ header from plain ASCII starting with "MZ"
    const hasBinaryStub =
      buffer.byteLength >= 64 &&
      (buffer.includes(0) ||
        buffer.subarray(0, 64).some((b) => b < 0x09 || (b > 0x0d && b < 0x20)));
    if (hasBinaryStub) {
      return { category: 'executable', detectedMime: 'application/x-msdownload', reason: 'PE/MZ executable detected' };
    }
  }

  // 2. Raster Images
  if (
    buffer.byteLength >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { category: 'image', detectedMime: 'image/png' };
  }

  if (buffer.byteLength >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { category: 'image', detectedMime: 'image/jpeg' };
  }

  if (
    buffer.byteLength >= 6 &&
    (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      buffer.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return { category: 'image', detectedMime: 'image/gif' };
  }

  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { category: 'image', detectedMime: 'image/webp' };
  }

  if (buffer.byteLength >= 4 && buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return { category: 'image', detectedMime: 'image/x-icon' };
  }

  if (buffer.byteLength >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d && buffer.byteLength >= 26 && buffer.includes(0)) {
    return { category: 'image', detectedMime: 'image/bmp' };
  }

  // 3. PDF
  if (hasPdfHeader(buffer)) {
    return { category: 'pdf', detectedMime: 'application/pdf' };
  }

  // 4. ZIP / OOXML / ODF
  if (
    buffer.byteLength >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    ((buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06) ||
      (buffer[2] === 0x07 && buffer[3] === 0x08))
  ) {
    return { category: 'zip', detectedMime: 'application/zip' };
  }

  // 5. Legacy Microsoft OLE2 binary compound document (.doc/.xls/.ppt)
  if (
    buffer.byteLength >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return { category: 'ole2', detectedMime: 'application/x-ole-storage' };
  }

  if (buffer.byteLength >= 5 && buffer.subarray(0, 5).toString('ascii') === '{\\rtf') {
    return { category: 'rtf', detectedMime: 'application/rtf' };
  }

  // 6. Audio / Video containers & streams
  if (
    buffer.byteLength >= 4 &&
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return { category: 'video', detectedMime: 'video/webm' };
  }

  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return { category: 'audio', detectedMime: 'audio/wav' };
  }

  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'AVI '
  ) {
    return { category: 'video', detectedMime: 'video/x-msvideo' };
  }

  if (buffer.byteLength >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii').toLowerCase();
    if (brand === 'm4a ' || brand === 'm4b ') {
      return { category: 'audio', detectedMime: 'audio/mp4' };
    }
    if (brand === 'qt  ') {
      return { category: 'video', detectedMime: 'video/quicktime' };
    }
    return { category: 'video', detectedMime: 'video/mp4' };
  }

  if (buffer.byteLength >= 4 && buffer.subarray(0, 4).toString('ascii') === 'OggS') {
    return { category: 'audio', detectedMime: 'audio/ogg' };
  }

  if (buffer.byteLength >= 4 && buffer.subarray(0, 4).toString('ascii') === 'fLaC') {
    return { category: 'audio', detectedMime: 'audio/flac' };
  }

  if (buffer.byteLength >= 3 && buffer.subarray(0, 3).toString('ascii') === 'ID3') {
    return { category: 'audio', detectedMime: 'audio/mpeg' };
  }

  if (buffer.byteLength >= 2 && buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0) {
    if ((buffer[1] & 0xf6) === 0xf0) {
      return { category: 'audio', detectedMime: 'audio/aac' };
    }
    return { category: 'audio', detectedMime: 'audio/mpeg' };
  }

  // 7. Textual inspection (shebang, active markup, or plain UTF-8 text)
  if (isMostlyPrintableUtf8(buffer)) {
    const sampleText = buffer.subarray(0, Math.min(buffer.byteLength, 4096)).toString('utf8');
    if (sampleText.trimStart().startsWith('#!/')) {
      return { category: 'executable', detectedMime: 'application/x-sh', reason: 'Script shebang detected' };
    }
    const activeReason = looksLikeActiveMarkup(sampleText);
    if (activeReason) {
      const lower = sampleText.toLowerCase();
      const detectedMime = lower.includes('<svg')
        ? 'image/svg+xml'
        : lower.includes('<?xml')
          ? 'application/xml'
          : 'text/html';
      return { category: 'active_markup', detectedMime, reason: activeReason };
    }
    return { category: 'text', detectedMime: 'text/plain' };
  }

  return { category: 'unknown', detectedMime: null };
}

/**
 * Validates filename, size, extension, declared MIME, and content magic signatures.
 * Computes verified sizeBytes and canonical MIME type from actual bytes.
 */
export function inspectAndValidateUpload(input: InspectUploadInput): ValidatedUploadResult {
  const cleanFileName = sanitizeOriginalFilename(input.originalFileName, 'upload.bin');
  const extension = path.posix.extname(cleanFileName).toLowerCase();

  if (isBlockedFilename(cleanFileName)) {
    throw new BadRequestException({
      code: 'DISALLOWED_FILE_TYPE',
      message: `File type "${extension || cleanFileName}" is not permitted.`,
    });
  }

  const declaredMime = normalizeMimeType(input.mimeType);
  if (isDangerousMimeType(declaredMime)) {
    throw new BadRequestException({
      code: 'DISALLOWED_FILE_TYPE',
      message: `Content type "${declaredMime}" is not permitted.`,
    });
  }

  if (input.allowedExtensions && (!extension || !input.allowedExtensions.has(extension))) {
    throw new BadRequestException({
      code: 'UNSUPPORTED_FILE_TYPE',
      message: `Unsupported file format "${extension || 'unknown'}".`,
    });
  }

  const decoded = decodeUploadBufferStrict(input.buffer, input.contentBase64);
  if (decoded.dataUrlMime && isDangerousMimeType(decoded.dataUrlMime)) {
    throw new BadRequestException({
      code: 'DISALLOWED_FILE_TYPE',
      message: `Content type "${decoded.dataUrlMime}" is not permitted.`,
    });
  }

  const buf = decoded.buffer;
  const sizeBytes = buf.byteLength;
  if (sizeBytes === 0) {
    throw new BadRequestException({
      code: 'EMPTY_UPLOAD_FILE',
      message: 'Uploaded file is empty.',
    });
  }

  const maxBytes = input.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  if (sizeBytes > maxBytes) {
    throw new PayloadTooLargeException({
      code: 'ATTACHMENT_TOO_LARGE',
      message: `File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))}MB.`,
    });
  }

  const signature = detectFileSignature(buf);
  if (signature.category === 'executable') {
    throw new BadRequestException({
      code: 'DISALLOWED_FILE_TYPE',
      message: 'Executable files and scripts are not permitted.',
    });
  }
  if (signature.category === 'active_markup') {
    throw new BadRequestException({
      code: 'DISALLOWED_FILE_TYPE',
      message: 'Active HTML, SVG, XML, or script markup is not permitted in uploads.',
    });
  }

  if (input.requireImage) {
    if (signature.category !== 'image' || !signature.detectedMime) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE_FILE',
        message: 'Uploaded file is not a supported raster image (PNG, JPEG, GIF, WebP).',
      });
    }
    if (
      declaredMime &&
      (!declaredMime.startsWith('image/') || isDangerousMimeType(declaredMime))
    ) {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Declared content type does not match detected image format.',
      });
    }
    return {
      cleanFileName,
      extension: extension || `.${signature.detectedMime.split('/')[1] || 'png'}`,
      buffer: buf,
      sizeBytes,
      verifiedMimeType: signature.detectedMime,
      signature,
    };
  }

  // Extension vs magic signature consistency checks
  if (RASTER_IMAGE_EXTS.has(extension) || (declaredMime.startsWith('image/') && declaredMime !== '')) {
    if (signature.category !== 'image' || !signature.detectedMime) {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Image extension/MIME does not match binary image signature.',
      });
    }
    // Check cross-format image spoofing when extension explicitly asserts another raster format
    const extMime = EXTENSION_CANONICAL_MIME[extension];
    if (
      input.strictExtensionMatch &&
      extMime &&
      signature.detectedMime !== extMime &&
      !(extension === '.jpg' && signature.detectedMime === 'image/jpeg')
    ) {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: `File content (${signature.detectedMime}) does not match extension (${extension}).`,
      });
    }
  } else if (AUDIO_VIDEO_EXTS.has(extension) || declaredMime.startsWith('audio/') || declaredMime.startsWith('video/')) {
    if (signature.category !== 'audio' && signature.category !== 'video') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Audio/video file does not match recognized media container signature.',
      });
    }
  } else if (OOXML_OR_ZIP_EXTS.has(extension)) {
    if (signature.category !== 'zip') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Archive/Office document does not match ZIP container signature.',
      });
    }
  } else if (LEGACY_OLE2_EXTS.has(extension)) {
    if (signature.category !== 'ole2' && signature.category !== 'zip' && signature.category !== 'rtf' && signature.category !== 'text') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Legacy Office document signature mismatch.',
      });
    }
  } else if (extension === '.pdf' || declaredMime === 'application/pdf') {
    if (signature.category !== 'pdf' && signature.category !== 'text') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'PDF file payload does not match PDF or safe text signature.',
      });
    }
  } else if (TEXT_EXTS.has(extension)) {
    if (signature.category !== 'text') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Text file contains disallowed binary content.',
      });
    }
  }

  // Also reject claiming an incompatible broad category (e.g., application/pdf with PNG bytes)
  if (declaredMime && declaredMime !== 'application/octet-stream') {
    if (declaredMime === 'application/pdf' && signature.category !== 'pdf' && signature.category !== 'text') {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Declared application/pdf content does not match payload.',
      });
    }
    if (
      (declaredMime.startsWith('text/') && declaredMime !== 'text/rtf') &&
      signature.category !== 'text'
    ) {
      throw new BadRequestException({
        code: 'MIME_MISMATCH',
        message: 'Declared text content type does not match payload.',
      });
    }
  }

  // Compute authoritative verified MIME type (never blindly echo untrusted input.mimeType)
  let verifiedMimeType = 'application/octet-stream';
  if (signature.category === 'image' && signature.detectedMime) {
    verifiedMimeType = signature.detectedMime;
  } else if (signature.category === 'pdf') {
    verifiedMimeType = 'application/pdf';
  } else if (extension === '.pdf') {
    verifiedMimeType = 'text/plain';
  } else if (signature.category === 'zip') {
    verifiedMimeType = EXTENSION_CANONICAL_MIME[extension] || 'application/zip';
  } else if (signature.category === 'ole2') {
    verifiedMimeType = EXTENSION_CANONICAL_MIME[extension] || 'application/octet-stream';
  } else if (signature.category === 'rtf') {
    verifiedMimeType = 'application/rtf';
  } else if (signature.category === 'audio' || signature.category === 'video') {
    // Preserve webm audio/video distinction when declared safely, otherwise use detected MIME
    if (extension === '.webm' && declaredMime.startsWith('video/')) {
      verifiedMimeType = 'video/webm';
    } else if (extension === '.webm') {
      verifiedMimeType = 'audio/webm';
    } else if (signature.detectedMime) {
      verifiedMimeType = signature.detectedMime;
    } else {
      verifiedMimeType = EXTENSION_CANONICAL_MIME[extension] || 'application/octet-stream';
    }
  } else if (signature.category === 'text') {
    verifiedMimeType = EXTENSION_CANONICAL_MIME[extension] || 'text/plain';
  } else if (EXTENSION_CANONICAL_MIME[extension]) {
    verifiedMimeType = EXTENSION_CANONICAL_MIME[extension];
  }

  return {
    cleanFileName,
    extension,
    buffer: buf,
    sizeBytes,
    verifiedMimeType,
    signature,
  };
}

/**
 * Normalizes and validates a relative object storage key, rejecting path traversal,
 * NUL bytes, backslashes, URL schemes, and leading slashes.
 */
export function normalizeAndValidateStorageKey(rawKey?: string | null): string {
  const raw = String(rawKey || '').trim();
  if (!raw) {
    throw new BadRequestException({ code: 'INVALID_STORAGE_KEY', message: 'Storage key is empty.' });
  }
  if (raw.includes('\0') || raw.includes('\\') || /^[a-zA-Z]+:\/\//.test(raw) || /^[a-zA-Z]:/.test(raw)) {
    throw new BadRequestException({ code: 'INVALID_STORAGE_KEY', message: 'Invalid storage key format.' });
  }
  const stripped = raw.replace(/^\/+/, '');
  const segments = stripped.split('/').filter((s) => s.length > 0);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    throw new BadRequestException({ code: 'INVALID_STORAGE_KEY', message: 'Storage key contains invalid path segments.' });
  }
  return segments.join('/');
}

/**
 * Resolves a candidate relative key strictly within rootDir (+ path.sep) and verifies
 * that no existing symlink along the path resolves outside rootDir.
 */
export function resolveContainedStoragePath(rootDir: string, relativeKey: string): string {
  const normalizedKey = normalizeAndValidateStorageKey(relativeKey);
  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.resolve(resolvedRoot, normalizedKey);
  if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + path.sep)) {
    throw new BadRequestException({ code: 'INVALID_STORAGE_PATH', message: 'Storage path escapes containment root.' });
  }

  // Symlink escape guard for candidate AND any existing ancestor directories up to resolvedRoot
  const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync(resolvedRoot) : resolvedRoot;
  let cursor = candidate;
  while (cursor.length >= resolvedRoot.length) {
    let stat: fs.Stats | null = null;
    try {
      stat = fs.lstatSync(cursor);
    } catch {
      stat = null;
    }
    if (stat) {
      if (stat.isSymbolicLink()) {
        let linkReal: string | null = null;
        try {
          linkReal = fs.realpathSync(cursor);
        } catch {
          // Broken symlink target: readlink and resolve manually to verify containment
          const rawTarget = fs.readlinkSync(cursor);
          linkReal = path.resolve(path.dirname(cursor), rawTarget);
        }
        if (linkReal !== realRoot && !linkReal.startsWith(realRoot + path.sep)) {
          throw new BadRequestException({ code: 'INVALID_STORAGE_PATH', message: 'Symbolic link target escapes storage root.' });
        }
      }
      if (cursor !== resolvedRoot) {
        try {
          const realCursor = fs.realpathSync(cursor);
          if (realCursor !== realRoot && !realCursor.startsWith(realRoot + path.sep)) {
            throw new BadRequestException({ code: 'INVALID_STORAGE_PATH', message: 'Storage path escapes containment root.' });
          }
        } catch (err) {
          if (err instanceof BadRequestException) throw err;
        }
      }
      break;
    }
    if (cursor === resolvedRoot) break;
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  return candidate;
}

export interface SafeDeliveryInput {
  mimeType?: string | null;
  fileName?: string | null;
  buffer: Buffer;
  inlineRequested?: boolean;
}

export interface SafeDeliveryHeaders {
  contentType: string;
  disposition: 'inline' | 'attachment';
  contentDispositionHeader: string;
  headers: Record<string, string>;
}

export function buildSafeContentDisposition(disposition: 'inline' | 'attachment', fileName?: string | null): string {
  const cleanName = sanitizeOriginalFilename(fileName, 'file');
  const asciiFallback = cleanName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '_');
  const encoded = encodeURIComponent(cleanName);
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function isSafePreviewMimeForPresignedUrl(mimeType?: string | null, fileName?: string | null): boolean {
  if (isBlockedFilename(fileName)) return false;
  const mime = normalizeMimeType(mimeType);
  if (isDangerousMimeType(mime)) return false;
  return (
    SAFE_INLINE_IMAGE_MIMES.has(mime) ||
    SAFE_INLINE_MEDIA_MIMES.has(mime) ||
    SAFE_INLINE_TEXT_MIMES.has(mime) ||
    mime === 'application/pdf'
  );
}

/**
 * Computes conservative download/preview HTTP headers.
 * Active/untrusted content is always forced to `attachment` + `application/octet-stream`,
 * and `inline` is restricted to explicitly verified safe non-active formats.
 */
export function resolveSafeDeliveryHeaders(input: SafeDeliveryInput): SafeDeliveryHeaders {
  const safeName = sanitizeOriginalFilename(input.fileName, 'attachment');
  const ext = path.posix.extname(safeName).toLowerCase();
  const declaredMime = normalizeMimeType(input.mimeType);
  const sig = detectFileSignature(input.buffer);

  let contentType = declaredMime || 'application/octet-stream';
  let forceAttachment = false;

  if (
    isBlockedFilename(safeName) ||
    isDangerousMimeType(declaredMime) ||
    sig.category === 'executable' ||
    sig.category === 'active_markup'
  ) {
    contentType = 'application/octet-stream';
    forceAttachment = true;
  } else if (sig.category === 'image' && sig.detectedMime && SAFE_INLINE_IMAGE_MIMES.has(sig.detectedMime)) {
    contentType = sig.detectedMime;
  } else if (declaredMime === 'application/pdf' || ext === '.pdf') {
    if (sig.category === 'pdf') {
      contentType = 'application/pdf';
    } else if (sig.category === 'text') {
      contentType = 'text/plain; charset=utf-8';
      forceAttachment = true;
    } else {
      contentType = 'application/octet-stream';
      forceAttachment = true;
    }
  } else if (SAFE_INLINE_MEDIA_MIMES.has(declaredMime) && (sig.category === 'audio' || sig.category === 'video')) {
    contentType = declaredMime;
  } else if ((sig.category === 'audio' || sig.category === 'video') && sig.detectedMime && SAFE_INLINE_MEDIA_MIMES.has(sig.detectedMime)) {
    contentType = sig.detectedMime;
  } else if (SAFE_INLINE_TEXT_MIMES.has(declaredMime) && sig.category === 'text') {
    contentType = declaredMime === 'application/json' ? 'application/json; charset=utf-8' : `${declaredMime}; charset=utf-8`;
  } else {
    // Unknown or Office/archive binary types cannot be safely rendered inline
    contentType = EXTENSION_CANONICAL_MIME[ext] || declaredMime || 'application/octet-stream';
    if (isDangerousMimeType(contentType)) {
      contentType = 'application/octet-stream';
    }
    forceAttachment = true;
  }

  const baseServedMime = normalizeMimeType(contentType);
  const canInline =
    !forceAttachment &&
    (SAFE_INLINE_IMAGE_MIMES.has(baseServedMime) ||
      SAFE_INLINE_MEDIA_MIMES.has(baseServedMime) ||
      SAFE_INLINE_TEXT_MIMES.has(baseServedMime) ||
      baseServedMime === 'application/pdf');

  const disposition: 'inline' | 'attachment' = input.inlineRequested && canInline ? 'inline' : 'attachment';
  const contentDispositionHeader = buildSafeContentDisposition(disposition, safeName);

  const csp =
    disposition === 'inline' && baseServedMime === 'application/pdf'
      ? "default-src 'none'; script-src 'none'; style-src 'none'; frame-ancestors 'none'"
      : "default-src 'none'; sandbox; script-src 'none'; object-src 'none'; style-src 'none'; frame-ancestors 'none'";

  return {
    contentType,
    disposition,
    contentDispositionHeader,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(input.buffer.byteLength),
      'Content-Disposition': contentDispositionHeader,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Resource-Policy': 'same-site',
      'Content-Security-Policy': csp,
    },
  };
}

export function applySafeDownloadHeaders(res: Response, input: SafeDeliveryInput): SafeDeliveryHeaders {
  const resolved = resolveSafeDeliveryHeaders(input);
  for (const [key, value] of Object.entries(resolved.headers)) {
    res.setHeader(key, value);
  }
  return resolved;
}

export function clampPresignedTtlSeconds(raw?: number): number {
  const parsed = Number(raw ?? 300);
  if (!Number.isFinite(parsed)) return 300;
  return Math.max(MIN_PRESIGNED_TTL_SECONDS, Math.min(MAX_PRESIGNED_TTL_SECONDS, Math.floor(parsed)));
}
