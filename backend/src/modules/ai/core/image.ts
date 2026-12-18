/**
 * Image intake for AI vision requests (Groq integration, Part 03). No image library is used: the format is
 * identified from its signature, dimensions are read from the header (never by decoding pixels, so a
 * decompression bomb is refused before anything expands it), and metadata segments are dropped from the copy that
 * goes to the provider. The stored original is never changed: evidence retention keeps the uploaded bytes.
 *
 * Accepted: JPEG, PNG and WebP. GIF (animation), HEIC, SVG (script) and everything else are refused.
 */
import * as crypto from 'crypto';
import { AiException } from './ai-errors';

export type ImageFormat = 'jpeg' | 'png' | 'webp';
const MIME: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export const IMAGE_LIMITS = {
  /** Default per-image byte cap; the platform setting may lower it. */
  maxBytes: 8 * 1024 * 1024,
  maxDimension: 8192,
  minDimension: 16,
  /** Pixel budget per image: about 40 megapixels. Larger images are refused as possible decompression bombs. */
  maxPixels: 40_000_000,
};

export interface ValidatedImage {
  format: ImageFormat;
  mimeType: string;
  width: number;
  height: number;
  /** Bytes sent to the provider: metadata (EXIF, XMP, IPTC, text chunks, comments) removed. */
  bytes: Buffer;
  /** SHA-256 of the original upload; used in cache keys and logs instead of the image itself. */
  sha256: string;
  originalBytes: number;
  metadataRemoved: boolean;
}

export function sniffImage(buf: Buffer): ImageFormat | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'png';
  if (
    buf.length >= 12 &&
    buf.toString('latin1', 0, 4) === 'RIFF' &&
    buf.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'webp';
  return null;
}

/** Declared MIME types accepted for image uploads (the bytes still decide). */
export function isAllowedImageMime(mime: string | null | undefined): boolean {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  return ['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp'].includes(m);
}

const bad = (message: string) => new AiException('AI_INVALID_INPUT', message);

/** Width and height from the header, or null when the header is malformed. */
export function imageDimensions(
  buf: Buffer,
  format: ImageFormat,
): { width: number; height: number } | null {
  try {
    if (format === 'png') {
      if (buf.length < 24 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (format === 'jpeg') {
      let i = 2;
      while (i + 4 <= buf.length) {
        if (buf[i] !== 0xff) return null;
        const marker = buf[i + 1];
        if (marker === 0xff) {
          i++;
          continue;
        }
        if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
          i += 2;
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) return null;
        const len = buf.readUInt16BE(i + 2);
        if (len < 2) return null;
        // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          if (i + 9 > buf.length) return null;
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
      return null;
    }
    // WebP
    const chunk = buf.toString('latin1', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      if (buf[20] !== 0x2f) return null;
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  } catch {
    return null;
  }
}

/** JPEG without APP1 (EXIF, XMP), APP13 (IPTC) and COM segments; image data untouched. */
function stripJpeg(buf: Buffer): Buffer {
  const parts: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return buf;
    const marker = buf[i + 1];
    if (marker === 0xda) {
      parts.push(buf.subarray(i));
      return Buffer.concat(parts);
    }
    if (marker === 0xd9) {
      parts.push(buf.subarray(i));
      return Buffer.concat(parts);
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return buf;
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) parts.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return buf;
}

/** PNG without text, EXIF and time chunks. */
function stripPng(buf: Buffer): Buffer {
  const parts: Buffer[] = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) return buf;
    if (!['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].includes(type)) parts.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') return Buffer.concat(parts);
  }
  return buf;
}

/** WebP without EXIF and XMP chunks; the VP8X flags and the RIFF size are corrected. */
function stripWebp(buf: Buffer): Buffer {
  if (buf.toString('latin1', 12, 16) !== 'VP8X') return buf;
  const parts: Buffer[] = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const type = buf.toString('latin1', i, i + 4);
    const len = buf.readUInt32LE(i + 4);
    const end = i + 8 + len + (len % 2);
    if (i + 8 + len > buf.length) return buf;
    if (type !== 'EXIF' && type !== 'XMP ') parts.push(buf.subarray(i, Math.min(end, buf.length)));
    i = end;
  }
  const body = Buffer.concat(parts);
  // VP8X flags: bit 3 EXIF, bit 2 XMP
  body[8] = body[8] & ~0x0c;
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}

/**
 * Validates one image for a vision request and returns the provider copy. Throws AI_INVALID_INPUT (no provider
 * call, no charge) for a wrong type, a spoofed MIME type, an oversized file, unreadable or extreme dimensions.
 */
export function validateImage(
  buf: Buffer,
  declaredMime: string | null | undefined,
  maxBytes = IMAGE_LIMITS.maxBytes,
): ValidatedImage {
  if (!Buffer.isBuffer(buf) || !buf.length) throw bad('The image is empty.');
  if (buf.length > maxBytes)
    throw bad(`The image is larger than ${Math.floor(maxBytes / (1024 * 1024))} MB.`);
  const format = sniffImage(buf);
  if (!format) throw bad('Only JPEG, PNG and WebP images can be analysed.');
  const declared = (declaredMime || '').split(';')[0].trim().toLowerCase();
  if (
    declared &&
    declared !== 'application/octet-stream' &&
    (!isAllowedImageMime(declared) ||
      (declared === 'image/png') !== (format === 'png') ||
      (declared === 'image/webp') !== (format === 'webp'))
  )
    throw bad('The file type does not match its contents.');
  const dim = imageDimensions(buf, format);
  if (!dim || !dim.width || !dim.height) throw bad('The image could not be read.');
  if (dim.width < IMAGE_LIMITS.minDimension || dim.height < IMAGE_LIMITS.minDimension)
    throw bad('The image is too small to analyse.');
  if (
    dim.width > IMAGE_LIMITS.maxDimension ||
    dim.height > IMAGE_LIMITS.maxDimension ||
    dim.width * dim.height > IMAGE_LIMITS.maxPixels
  )
    throw bad(
      `The image is too large to analyse (${dim.width}×${dim.height}). Use one under ${IMAGE_LIMITS.maxDimension} pixels a side.`,
    );
  const stripped =
    format === 'jpeg' ? stripJpeg(buf) : format === 'png' ? stripPng(buf) : stripWebp(buf);
  return {
    format,
    mimeType: MIME[format],
    width: dim.width,
    height: dim.height,
    bytes: stripped,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    originalBytes: buf.length,
    metadataRemoved: stripped.length !== buf.length,
  };
}

/** The data URL sent to the provider: built only from validated bytes, never from a caller-supplied URL. */
export function imageDataUrl(img: ValidatedImage): string {
  return `data:${img.mimeType};base64,${img.bytes.toString('base64')}`;
}
