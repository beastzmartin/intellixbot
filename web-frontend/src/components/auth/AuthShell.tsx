'use client';

import React, { useEffect, useState } from 'react';
import { saasApi, Site } from '@/lib/api/saas.api';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

export function useSite(): Site | null {
  const [site, setSite] = useState<Site | null>(null);
  useEffect(() => {
    saasApi.site().then(setSite, () => undefined);
    // Remembers who referred a new visitor until the account exists
    const code = new URLSearchParams(window.location.search).get('ref');
    if (code && /^[A-Za-z0-9]{4,20}$/.test(code)) localStorage.setItem('atmp-referral', code);
  }, []);
  return site;
}

export function BrandMark({ className = '' }: { className?: string }) {
  const name = useSite()?.appName || 'IntellixBot';
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">
        {name.charAt(0)}
      </span>
      <span className="text-lg font-bold tracking-tight">{name}</span>
    </span>
  );
}

const HIGHLIGHTS = [
  { title: 'One account', desc: 'Password, WhatsApp, or email — every method opens the same workspaces.' },
  { title: 'Every role', desc: 'Owner in one workspace, employee or client in another. Switch without signing in again.' },
  { title: 'Protected', desc: 'Two-factor authentication, device sessions, and alerts you control.' },
];

/** Shared frame for sign-in, registration, recovery, and onboarding screens. */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const site = useSite();
  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="hidden w-[44%] max-w-2xl flex-col justify-between border-r border-border bg-surface p-12 lg:flex">
        <BrandMark />
        <div className="max-w-md">
          <h2 className="text-4xl font-bold leading-[1.15] tracking-tight">
            {site?.loginHeadline || 'All your work, behind one secure sign-in.'}
          </h2>
          <dl className="mt-10 space-y-6">
            {HIGHLIGHTS.map((h) => (
              <div key={h.title} className="border-l-2 border-primary/40 pl-4">
                <dt className="text-sm font-semibold">{h.title}</dt>
                <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">{h.desc}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-xs text-muted-foreground">Tasks, attendance, and client work in one place.</p>
      </aside>

      <main className="flex flex-1 flex-col items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-[400px]">
          <BrandMark className="mb-10 lg:hidden" />
          <header className="mb-7">
            <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">{title}</h1>
            {subtitle && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
          </header>
          {children}
          {footer && <div className="mt-8 text-center text-sm text-muted-foreground">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

const TONES = {
  error: { box: 'border-destructive/30 bg-destructive/10 text-destructive', Icon: AlertCircle },
  success: { box: 'border-success/30 bg-success/10 text-foreground', Icon: CheckCircle2 },
  info: { box: 'border-border bg-muted text-foreground', Icon: Info },
};

export function Notice({
  tone = 'error',
  children,
  className = '',
}: {
  tone?: keyof typeof TONES;
  children: React.ReactNode;
  className?: string;
}) {
  const { box, Icon } = TONES[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-xl border p-3 text-sm leading-relaxed ${box} ${className}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone === 'success' ? 'text-success' : ''}`} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
