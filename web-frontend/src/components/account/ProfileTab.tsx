'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { TextField } from '@/components/auth/fields';
import { ImageUpload } from '@/components/ui/ImageUpload';
import { onboardingApi } from '@/lib/api/onboarding.api';
import { usersApi } from '@/lib/api/users.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { errorText, Section } from './shared';

export function ProfileTab() {
  const { user, refreshProfile } = useAuth();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [timezone, setTimezone] = useState('UTC');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    setName(user?.displayName || '');
    setAvatar(user?.avatarUrl || '');
    setTimezone(user?.timezone || 'UTC');
  }, [user]);

  const zones = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') || [];
  const options = Array.from(new Set(['UTC', timezone, ...zones]));

  return (
    <Section title="My profile" description="How you appear everywhere. Email and mobile number are managed under Login Methods.">
      <form
        className="max-w-md space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMessage(null);
          try {
            await usersApi.updateProfile({ displayName: name.trim(), avatarUrl: avatar.trim(), timezone });
            await refreshProfile();
            setMessage({ tone: 'success', text: 'Profile saved.' });
          } catch (err) {
            setMessage({ tone: 'error', text: errorText(err) });
          } finally {
            setBusy(false);
          }
        }}
      >
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        <TextField label="Full name" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="name" />
        <ImageUpload
          label="Photo"
          hint="PNG, JPG or WebP, up to 5 MB"
          round
          value={avatar}
          upload={async (file, onProgress) => (await onboardingApi.uploadAvatar(file, onProgress)).avatarUrl}
          onUploaded={setAvatar}
        />
        <label className="block text-sm font-medium">
          Timezone
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="mt-1.5 h-11 w-full rounded-xl border border-border bg-input px-3 text-sm font-normal"
          >
            {options.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </select>
        </label>
        <Button type="submit" loading={busy} disabled={name.trim().length < 2}>
          Save changes
        </Button>
      </form>
    </Section>
  );
}
