'use client';

import Link from 'next/link';
import { PageIntro, useSite } from '@/components/public/PublicShell';

/** Shows approved external Privacy Policy link when configured in Platform Settings, otherwise platform policy summary. */
export default function LegalPage() {
  const site = useSite();
  return (
    <>
      <PageIntro title="Privacy Policy" />
      <div className="mx-auto max-w-4xl space-y-6 px-5 pb-20 text-sm leading-relaxed text-muted-foreground">
        {site?.privacyUrl && (
          <div className="rounded-xl border border-border bg-surface p-4 text-foreground">
            Official policy document:{' '}
            <a className="font-medium text-primary hover:underline" href={site.privacyUrl} target="_blank" rel="noreferrer">
              Read the published Privacy Policy
            </a>
          </div>
        )}
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">1. Authentication Data We Process</h2>
          <p>
            We process your verified email address, canonical E.164 mobile number, display name, profile photo, hashed password
            (never stored in plaintext), linked OAuth subject identifiers, active device session metadata, and security audit logs.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">2. Verification Codes &amp; Encryption</h2>
          <p>
            One-time verification codes (WhatsApp OTP and email OTP) are stored as single-use keyed HMAC-SHA256 digests and expire
            automatically. Runtime provider credentials and two-factor secrets are encrypted at rest with AES-256-GCM.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">3. Your Controls</h2>
          <p>
            You can review connected sign-in methods, revoke active sessions, configure authenticator two-factor protection, and
            update your verified contact methods directly in Account &amp; Security settings.
          </p>
        </section>
        <div className="pt-2">
          <Link href="/register" className="font-medium text-primary hover:underline">
            Back to sign up
          </Link>
        </div>
      </div>
    </>
  );
}
