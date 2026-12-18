import { AudioFormat } from './ai.constants';
import { AiException } from './ai-errors';

/**
 * Declared upload types accepted for speech. The declared type is only a first gate: the bytes are identified
 * again by `sniffAudioFormat`, which decides. Browsers label recordings `audio/webm`, `video/webm` or `audio/mp4`.
 */
const AUDIO_UPLOAD_MIME =
  /^(audio\/(wav|x-wav|wave|vnd\.wave|mpeg|mp3|mp4|m4a|x-m4a|aac|x-aac|flac|x-flac|ogg|opus|webm)|video\/(webm|mp4)|application\/ogg|application\/octet-stream)$/;

export function isAllowedAudioMime(mime: string | null | undefined): boolean {
  return AUDIO_UPLOAD_MIME.test(
    String(mime || '')
      .split(';')[0]
      .trim()
      .toLowerCase(),
  );
}

export function assertAudioUpload(mime: string | null | undefined): void {
  if (!isAllowedAudioMime(mime))
    throw new AiException(
      'AI_UNSUPPORTED_AUDIO',
      'Upload an audio file (wav, mp3, m4a, ogg, webm, flac).',
    );
}

/**
 * Identifies an audio container from its first bytes. The declared MIME type or file name is not trusted:
 * only these signatures are accepted.
 */
export function sniffAudioFormat(buf: Buffer): AudioFormat | null {
  if (buf.length < 12) return null;
  const ascii = (start: number, len: number) => buf.toString('latin1', start, start + len);
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'wav';
  if (ascii(0, 4) === 'fLaC') return 'flac';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (buf.readUInt32BE(0) === 0x1a45dfa3) return 'webm'; // EBML (WebM / Matroska), as recorded by browsers
  if (ascii(4, 4) === 'ftyp') return 'm4a'; // MP4 / M4A family
  if (ascii(0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac'; // ADTS
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3'; // MPEG audio frame sync
  return null;
}

/** Exact duration of a PCM WAV file from its header, or null when the header is unusual. */
export function wavDurationSeconds(buf: Buffer): number | null {
  if (sniffAudioFormat(buf) !== 'wav') return null;
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('latin1', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 16 <= buf.length) byteRate = buf.readUInt32LE(offset + 16);
    if (id === 'data')
      return byteRate > 0 ? Math.min(size, buf.length - offset - 8) / byteRate : null;
    offset += 8 + size + (size % 2);
  }
  return null;
}

/**
 * A WAV file the speech models can read: PCM (1), IEEE float (3) or extensible (0xFFFE) with 1–2 channels and a
 * sane sample rate. Compressed or malformed WAV variants are refused before anything is reserved or uploaded.
 */
export function isPcmCompatibleWav(buf: Buffer): boolean {
  if (sniffAudioFormat(buf) !== 'wav') return false;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('latin1', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      if (offset + 24 > buf.length) return false;
      const fmt = buf.readUInt16LE(offset + 8);
      const channels = buf.readUInt16LE(offset + 10);
      const rate = buf.readUInt32LE(offset + 12);
      return (
        [1, 3, 0xfffe].includes(fmt) &&
        channels >= 1 &&
        channels <= 2 &&
        rate >= 8_000 &&
        rate <= 192_000
      );
    }
    offset += 8 + size + (size % 2);
  }
  return false;
}

/**
 * Whisper takes ISO-639-1 codes. Hinglish, "mixed" and "auto" leave detection to the model (Hinglish gets a
 * romanised style prompt instead). Language names people use are mapped; unknown values are dropped, never sent.
 */
const LANGUAGE_NAMES: Record<string, string> = {
  english: 'en',
  hindi: 'hi',
  bengali: 'bn',
  bangla: 'bn',
  assamese: 'as',
  asamiya: 'as',
  marathi: 'mr',
  tamil: 'ta',
  telugu: 'te',
  gujarati: 'gu',
  kannada: 'kn',
  malayalam: 'ml',
  punjabi: 'pa',
  urdu: 'ur',
  nepali: 'ne',
};

export function whisperLanguage(language?: string | null): string | undefined {
  if (!language) return undefined;
  const l = language.trim().toLowerCase();
  if (l === 'auto' || l === 'hinglish' || l === 'mixed') return undefined;
  if (LANGUAGE_NAMES[l]) return LANGUAGE_NAMES[l];
  return /^[a-z]{2}$/.test(l) ? l : undefined;
}
