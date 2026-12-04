'use client';

import React, { useEffect, useState } from 'react';
import { Mic } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { LiveDictation } from '@/components/voice/LiveDictation';
import { FALLBACK_LANGUAGES, fetchVoiceCapabilities, recognitionConstructor, type VoiceCapabilities } from '@/lib/voice/voice-session';

/**
 * Microphone button for any text field (comments, approval notes, search). Dictated text is only inserted into
 * the field; sending, approving or searching still needs the person's own action.
 */
export function DictateButton({
  workspaceId,
  onText,
  label = 'Dictate',
  disabled,
}: {
  workspaceId: string;
  onText: (text: string) => void;
  label?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [caps, setCaps] = useState<VoiceCapabilities | null>(null);
  const [language, setLanguage] = useState('en');
  const [supported, setSupported] = useState(false);

  useEffect(() => {
    setSupported(!!recognitionConstructor());
  }, []);
  useEffect(() => {
    void fetchVoiceCapabilities(workspaceId).then(setCaps);
  }, [workspaceId]);

  if (!supported || caps?.device?.allowed === false) return null;
  const languages = (caps?.languages?.length ? caps.languages : FALLBACK_LANGUAGES).filter((l) => l.deviceTag);

  return (
    <div className="w-full">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="gap-1"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <Mic className="h-3.5 w-3.5" strokeWidth={1.5} />
        {open ? 'Close dictation' : label}
      </Button>
      {open && (
        <div className="mt-2 rounded-lg border border-border bg-surface p-2.5">
          <label className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            Language
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-7 rounded-md border border-border bg-input px-2 text-xs text-foreground"
            >
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <LiveDictation
            language={language}
            languages={languages}
            deviceOnly={caps?.processing === 'DEVICE_ONLY'}
            onUse={(t) => {
              onText(t);
              setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}
