'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { tasksApi } from '@/lib/api/tasks.api';

/** Plays a voice comment through the authorized attachment download, and shows its transcript. */
export function VoiceCommentPlayer({
  attachmentId,
  durationSeconds,
  transcript,
  transcriptStatus,
}: {
  attachmentId: string;
  durationSeconds?: number | null;
  transcript?: string | null;
  transcriptStatus?: string | null;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const load = async () => {
    setState('loading');
    try {
      const { blob } = await tasksApi.downloadTaskAttachmentBlob(attachmentId, true);
      setUrl(URL.createObjectURL(blob));
      setState('idle');
    } catch {
      setState('error');
    }
  };

  const length =
    durationSeconds && durationSeconds > 0
      ? `${Math.floor(durationSeconds / 60)}:${String(durationSeconds % 60).padStart(2, '0')}`
      : null;

  return (
    <div className="space-y-1.5">
      {url ? (
        <audio controls autoPlay src={url} className="h-8 w-full" aria-label="Voice comment" />
      ) : (
        <button
          type="button"
          onClick={() => void load()}
          disabled={state === 'loading'}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
        >
          {state === 'loading' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
          Play voice note{length ? ` (${length})` : ''}
        </button>
      )}
      {state === 'error' ? <p className="text-[11px] text-destructive">Could not load the voice note.</p> : null}
      {transcript ? (
        <p className="text-[11px] italic text-muted-foreground">
          <span className="not-italic font-medium">Transcript: </span>
          {transcript}
        </p>
      ) : transcriptStatus === 'FAILED' ? (
        <p className="text-[11px] text-muted-foreground">Transcription failed.</p>
      ) : transcriptStatus === 'UNAVAILABLE' ? (
        <p className="text-[11px] text-muted-foreground">Transcription is not available in this workspace.</p>
      ) : null}
    </div>
  );
}
