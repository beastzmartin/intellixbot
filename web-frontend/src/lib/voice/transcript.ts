/** A timed piece of a voice transcript (seconds from the start). */
export interface VoiceTranscriptSegment {
  start: number;
  end: number;
  text: string;
}

/** Segments arrive parsed from comment actions and as a JSON string from the comment list; anything else is dropped. */
export function voiceSegments(raw: unknown): VoiceTranscriptSegment[] {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  return Array.isArray(value)
    ? value.filter(
        (s): s is VoiceTranscriptSegment =>
          !!s &&
          typeof (s as VoiceTranscriptSegment).text === 'string' &&
          typeof (s as VoiceTranscriptSegment).start === 'number' &&
          typeof (s as VoiceTranscriptSegment).end === 'number',
      )
    : [];
}

/** m:ss for a number of seconds. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
