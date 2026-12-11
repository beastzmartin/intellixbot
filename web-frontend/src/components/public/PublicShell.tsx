'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { saasApi, Site } from '@/lib/api/saas.api';
import { useAuth } from '@/lib/auth/AuthContext';

const LINKS: Array<[string, string]> = [['/features', 'Features'], ['/tasks-module', 'Tasks'], ['/attendance-module', 'Attendance'], ['/pricing', 'Pricing'], ['/help', 'Help'], ['/contact', 'Contact']];

export function useSite(): Site | null {
  const [s, setS] = useState<Site | null>(null);
  useEffect(() => {
    saasApi.site().then(setS, () => undefined);
  }, []);
  return s;
}

export function PublicShell({ children }: { children: React.ReactNode }) {
  const site = useSite();
  const { isAuthenticated } = useAuth();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('ref');
    if (code && /^[A-Za-z0-9]{4,20}$/.test(code)) localStorage.setItem('atmp-referral', code);
  }, []);
  const name = site?.appName || 'IntellixBot';
  const style = site?.primaryColor ? ({ '--primary': site.primaryColor, '--primary-hover': site.primaryColor } as React.CSSProperties) : undefined;
  const nav = LINKS.map(([h, n]) => (
    <Link key={h} href={h} aria-current={pathname === h ? 'page' : undefined} className={pathname === h ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}>
      {n}
    </Link>
  ));
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground" style={style}>
      {site?.maintenance.mode === 'FULL' && <p className="bg-warning/15 px-4 py-2 text-center text-sm">{site.maintenance.message || 'The platform is under maintenance.'}</p>}
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
          <Link href="/home" className="flex items-center gap-2.5 text-lg font-bold tracking-tight">
            {site?.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={site.logoUrl} alt="" className="h-8 w-auto" />
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-sm text-primary-foreground">{name.charAt(0)}</span>
            )}
            {name}
          </Link>
          <nav className="hidden items-center gap-5 text-sm lg:flex" aria-label="Main">{nav}</nav>
          <div className="ml-auto flex items-center gap-2">
            {isAuthenticated ? (
              <Link href="/dashboard"><Button>Open app</Button></Link>
            ) : (
              <>
                <Link href="/login" className="hidden px-2 text-sm font-medium sm:block">Sign in</Link>
                {site?.registrationEnabled !== false && <Link href="/register"><Button>Create account</Button></Link>}
              </>
            )}
            <button type="button" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)} className="rounded-lg p-2 lg:hidden">{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
          </div>
        </div>
        {open && <nav aria-label="Main" className="flex flex-col gap-3 border-t border-border px-5 py-4 text-sm lg:hidden">{nav}<Link href="/login">Sign in</Link></nav>}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted-foreground">
          <span>© {new Date().getFullYear()} {name}</span>
          <nav className="flex flex-wrap gap-5" aria-label="Footer">
            <Link href="/about" className="hover:text-foreground">About</Link>
            <Link href="/contact" className="hover:text-foreground">Contact</Link>
            <a href={site?.privacyUrl || '/privacy'} className="hover:text-foreground">Privacy</a>
            <a href={site?.termsUrl || '/terms'} className="hover:text-foreground">Terms</a>
            {Object.entries(site?.socialLinks || {}).filter(([, v]) => v).map(([k, v]) => <a key={k} href={v} rel="noopener noreferrer" target="_blank" className="capitalize hover:text-foreground">{k}</a>)}
          </nav>
        </div>
      </footer>
    </div>
  );
}

export function PageIntro({ title, text }: { title: string; text?: string }) {
  return (
    <div className="mx-auto max-w-6xl px-5 pb-8 pt-14">
      <h1 className="max-w-3xl text-3xl font-bold tracking-tight sm:text-4xl">{title}</h1>
      {text && <p className="mt-3 max-w-2xl text-lg leading-relaxed text-muted-foreground">{text}</p>}
    </div>
  );
}

export function FeatureList({ items }: { items: Array<[string, string]> }) {
  return (
    <dl className="mx-auto grid max-w-6xl gap-x-12 gap-y-8 px-5 pb-20 sm:grid-cols-2">
      {items.map(([t, d]) => (
        <div key={t} className="border-t border-border pt-4">
          <dt className="font-semibold">{t}</dt>
          <dd className="mt-1 leading-relaxed text-muted-foreground">{d}</dd>
        </div>
      ))}
    </dl>
  );
}
