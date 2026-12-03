import { AudioFormat } from './ai.constants';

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

/** Whisper takes ISO-639-1 codes. Hinglish and "auto" leave detection to the model. */
export function whisperLanguage(language?: string | null): string | undefined {
  if (!language) return undefined;
  const l = language.trim().toLowerCase();
  if (l === 'auto' || l === 'hinglish' || l === 'mixed') return undefined;
  if (l === 'english') return 'en';
  if (l === 'hindi') return 'hi';
  return /^[a-z]{2}$/.test(l) ? l : undefined;
}
