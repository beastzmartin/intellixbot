'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { OtpInput, TextField } from './fields';

/** Second factor: authenticator code, or a recovery code when the phone is unavailable. */
export function MfaStep({
  onSubmit,
  submitLabel = 'Verify',
  onBack,
}: {
  onSubmit: (proof: { code?: string; recoveryCode?: string }) => Promise<void>;
  submitLabel?: string;
  onBack?: () => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (value?: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(useRecovery ? { recoveryCode: recovery.trim() } : { code: value || code });
    } catch (err) {
      setCode('');
      setError(err instanceof Error ? err.message : 'That code is not valid.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-5"
      noValidate
    >
      {useRecovery ? (
        <TextField
          label="Recovery code"
          value={recovery}
          onChange={(e) => setRecovery(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          autoFocus
          error={error}
          hint="Each recovery code works once."
        />
      ) : (
        <OtpInput label="Authenticator code" value={code} onChange={setCode} onComplete={submit} error={error} disabled={busy} />
      )}
      <Button
        type="submit"
        loading={busy}
        disabled={useRecovery ? recovery.trim().length < 16 : code.length !== 6}
        className="h-11 w-full rounded-xl text-sm"
      >
        {submitLabel}
      </Button>
      <div className="flex items-center justify-between gap-3 text-sm">
        {onBack ? (
          <button type="button" onClick={onBack} className="text-muted-foreground hover:text-foreground">
            Back
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => {
            setUseRecovery((v) => !v);
            setError(null);
          }}
          className="font-medium text-primary hover:underline"
        >
          {useRecovery ? 'Use authenticator app' : 'Use a recovery code'}
        </button>
      </div>
    </form>
  );
}
