'use client';

import Link from 'next/link';
import { PageIntro, useSite } from '@/components/public/PublicShell';

/** Shows approved external Terms link when configured in Platform Settings, otherwise platform core terms. */
export default function LegalPage() {
  const site = useSite();
  return (
    <>
      <PageIntro title="Terms of Service" />
      <div className="mx-auto max-w-4xl space-y-6 px-5 pb-20 text-sm leading-relaxed text-muted-foreground">
        {site?.termsUrl && (
          <div className="rounded-xl border border-border bg-surface p-4 text-foreground">
            Official policy document:{' '}
            <a className="font-medium text-primary hover:underline" href={site.termsUrl} target="_blank" rel="noreferrer">
              Read the published Terms of Service
            </a>
          </div>
        )}
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">1. Unified Account &amp; Identity</h2>
          <p>
            You maintain one unified personal identity across workspaces. You are responsible for safeguarding your password,
            connected OAuth accounts, authenticator devices, and verified WhatsApp mobile number.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">2. Multi-Tenant Workspace Access</h2>
          <p>
            Access to organizational workspaces, tasks, projects, reports, and files is authorized strictly according to your
            workspace membership role or project invitation scope.
          </p>
        </section>
        <section className="space-y-1.5">
          <h2 className="text-base font-semibold text-foreground">3. Mobile Verification &amp; Account Security</h2>
          <p>
            Mandatory mobile verification via WhatsApp one-time passcode may be enforced during account creation, sign-in, and
            sensitive account updates to protect against unauthorized access.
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
