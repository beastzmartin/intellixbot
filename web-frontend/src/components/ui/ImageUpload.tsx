'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import { AssetImage } from '@/components/ui/AssetImage';
import { friendlyError, imageError } from '@/lib/onboarding/helpers';
import { cn } from '@/lib/utils';

/** Picks one image and uploads it right away. */
export function ImageUpload({
  label,
  hint,
  value,
  round,
  fallback,
  upload,
  onUploaded,
}: {
  label: string;
  hint: string;
  value?: string | null;
  round?: boolean;
  fallback?: React.ReactNode;
  upload: (file: File, onProgress: (percent: number) => void) => Promise<string>;
  onUploaded: (url: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const pick = async (file?: File) => {
    if (!file) return;
    const problem = imageError(file);
    setError(problem);
    if (problem) return;
    setPreview(URL.createObjectURL(file));
    setPercent(0);
    try {
      onUploaded(await upload(file, setPercent));
    } catch (err) {
      setPreview(null);
      setError(friendlyError(err));
    } finally {
      setPercent(null);
      if (input.current) input.current.value = '';
    }
  };

  const busy = percent !== null;
  return (
    <div>
      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          aria-label={`${value || preview ? 'Change' : 'Upload'} ${label.toLowerCase()}`}
          className={cn(
            'relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden border border-border bg-surface-hover text-muted-foreground transition-colors duration-150 hover:border-border-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            round ? 'rounded-full' : 'rounded-xl',
          )}
        >
          <AssetImage
            src={preview || value}
            alt={label}
            className="h-full w-full object-cover"
            fallback={fallback || <ImagePlus className="h-5 w-5" strokeWidth={1.5} aria-hidden />}
          />
          {busy && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/70">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            </span>
          )}
        </button>
        <div className="min-w-0">
          <p className="text-sm font-medium">{label}</p>
          <p className="mt-0.5 text-xs text-muted-foreground" aria-live="polite">
            {busy ? `Uploading ${percent}%` : hint}
          </p>
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={busy}
            className="mt-1 text-xs font-medium text-primary-ink hover:underline disabled:opacity-50"
          >
            {value || preview ? 'Change' : 'Upload'}
          </button>
        </div>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
