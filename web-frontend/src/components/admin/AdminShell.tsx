'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as Icons from 'lucide-react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { Notice } from '@/components/auth/AuthShell';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/components/theme/ThemeProvider';
import { ApiError } from '@/lib/api/errors';
import { visibleNav } from '@/lib/admin/navigation';
import { cn } from '@/lib/utils';
import { adminGet, useAdmin } from './kit';

interface Me {
  label: string;
  roleKey: string;
  roleName: string;
  isPrimaryOwner: boolean;
  permissions: string[];
}
interface AdminCtx extends Me {
  can: (p: string) => boolean;
}
const Ctx = createContext<AdminCtx | null>(null);
export function useAdminAccess(): AdminCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('Administration context is missing.');
  return c;
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <Gate>{children}</Gate>
    </ProtectedRoute>
  );
}

/** The server decides. This only explains what is missing. */
function Gate({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const load = useCallback(() => {
    setError(null);
    adminGet<Me>('/me').then(setMe, (e) => setError(e as ApiError));
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-medium tracking-tight">Platform administration</h1>
        <Notice tone={error.code === 'PLATFORM_ACCESS_DENIED' ? 'error' : 'info'}>{error.message}</Notice>
        <div className="flex flex-wrap gap-2">
          {error.code === 'PLATFORM_MFA_REQUIRED' ? (
            <Link href="/account?tab=mfa">
              <Button>Set up two-factor authentication</Button>
            </Link>
          ) : (
            error.code !== 'PLATFORM_ACCESS_DENIED' && <Button onClick={load}>Try again</Button>
          )}
          <Link href="/dashboard">
            <Button variant="secondary">Back to my workspace</Button>
          </Link>
        </div>
      </main>
    );
  }
  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center" aria-busy="true">
        <Icons.Loader2 className="h-6 w-6 animate-spin text-muted-foreground" strokeWidth={1.5} aria-label="Loading" />
      </div>
    );
  }
  return (
    <Ctx.Provider value={{ ...me, can: (p) => me.permissions.includes(p) }}>
      <Frame>{children}</Frame>
    </Ctx.Provider>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  const me = useAdminAccess();
  const pathname = usePathname() || '';
  const [open, setOpen] = useState(false);
  const { resolvedTheme, setTheme } = useTheme();
  useEffect(() => setOpen(false), [pathname]);
  // Open AI alerts (key, credit, outage, budget) next to the AI overview entry, kept current while visible
  const aiAlerts = useAdmin<{ open: number; critical: number }>(me.permissions.includes('ai.read') ? '/ai/control/alerts/summary' : null, { live: 30_000 });
  const badge = (path: string) => {
    if (path !== 'ai' || !aiAlerts.data?.open) return null;
    const { open: n, critical } = aiAlerts.data;
    return (
      <span
        className={cn('ml-auto shrink-0 rounded-full px-1.5 text-[11px] font-medium tabular-nums', critical ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}
        aria-label={`${n} open AI alert${n === 1 ? '' : 's'}${critical ? `, ${critical} critical` : ''}`}
      >
        {n}
      </span>
    );
  };
  const nav = (
    <nav aria-label="Administration" className="space-y-5 px-2 py-3">
      {visibleNav(me.permissions).map((g) => (
        <div key={g.name}>
          <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">{g.name}</p>
          <ul className="space-y-0.5">
            {g.items.map((x) => {
              const href = `/super-admin${x.path ? `/${x.path}` : ''}`;
              const active = pathname === href;
              const Icon = ((Icons as unknown as Record<string, React.ComponentType<{ className?: string; strokeWidth?: number }>>)[x.icon] || Icons.Circle) as React.ComponentType<{ className?: string; strokeWidth?: number }>;
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'relative flex h-8 items-center gap-2.5 rounded-lg border px-2 text-[13px] transition-colors duration-150',
                      active
                        ? 'bg-sidebar-active border-border text-foreground font-medium shadow-card dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'border-transparent text-muted-foreground hover:bg-sidebar-hover hover:text-foreground',
                    )}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-primary"
                      />
                    )}
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                    <span className="truncate">{x.name}</span>
                    {badge(x.path)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className={cn('fixed inset-y-0 left-0 z-40 flex w-[248px] flex-col border-r border-sidebar-border bg-sidebar transition-transform duration-200 ease-unslop md:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4">
          <Icons.ShieldCheck className="h-4 w-4 text-muted-foreground shrink-0" strokeWidth={1.5} aria-hidden />
          <span className="truncate text-[13px] font-medium">Platform administration</span>
        </div>
        <div className="flex-1 overflow-y-auto">{nav}</div>
        <div className="border-t border-sidebar-border p-3 text-xs">
          <p className="truncate font-medium text-foreground">{me.label}</p>
          <Link href="/dashboard" className="mt-1 inline-block text-muted-foreground hover:text-foreground transition-colors">
            Back to workspace
          </Link>
        </div>
      </aside>
      {open && <button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="fixed inset-0 z-30 bg-black/50 md:hidden" />}
      <div className="md:pl-[248px]">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/95 backdrop-blur-xs px-4 md:px-6">
          <button type="button" aria-label="Open menu" onClick={() => setOpen(true)} className="rounded-lg p-1.5 hover:bg-surface-hover md:hidden">
            <Icons.Menu className="h-4 w-4" strokeWidth={1.5} />
          </button>
          <GlobalSearch />
          <button type="button" aria-label="Switch light or dark mode" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')} className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground transition-colors">
            {resolvedTheme === 'dark' ? <Icons.Sun className="h-4 w-4" strokeWidth={1.5} /> : <Icons.Moon className="h-4 w-4" strokeWidth={1.5} />}
          </button>
        </header>
        <main className="mx-auto w-full max-w-[1480px] px-4 py-5 sm:px-6 sm:py-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}

type Hit = { id: string; name: string | null; detail?: string | null };

function GlobalSearch() {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<Record<string, Hit[]> | null>(null);
  const router = useRouter();
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    if (text.trim().length < 2) {
      setHits(null);
      return;
    }
    const t = setTimeout(() => {
      adminGet<Record<string, Hit[]>>(`/search?search=${encodeURIComponent(text.trim())}`).then(
        (h) => n === seq.current && setHits(h),
        () => n === seq.current && setHits(null),
      );
    }, 250);
    return () => clearTimeout(t);
  }, [text]);
  const groups: Array<[string, string, string]> = [
    ['users', 'Users', 'users'],
    ['workspaces', 'Workspaces', 'workspaces'],
    ['customers', 'Customers', 'customers'],
    ['tickets', 'Tickets', 'tickets'],
  ];
  const any = hits && groups.some(([k]) => hits[k]?.length);
  return (
    <div className="relative w-full max-w-md" onKeyDown={(e) => e.key === 'Escape' && setText('')}>
      <label className="flex h-8 items-center gap-2 rounded-lg border border-border bg-background px-2.5 focus-within:border-border-strong">
        <Icons.Search className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search platform" aria-label="Search the platform" className="w-full bg-transparent text-xs outline-none" />
      </label>
      {hits && (
        <div className="absolute left-0 right-0 top-10 max-h-96 overflow-y-auto rounded-xl border border-border bg-surface-elevated p-2 shadow-popover">
          {!any && <p className="p-3 text-xs text-muted-foreground">Nothing found</p>}
          {groups.map(([k, title, path]) =>
            hits[k]?.length ? (
              <div key={k} className="py-1">
                <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{title}</p>
                {hits[k].map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    className="block w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface-hover"
                    onClick={() => {
                      setText('');
                      router.push(`/super-admin/${path}?open=${h.id}`);
                    }}
                  >
                    <span className="block truncate font-medium">{h.name || 'Unnamed'}</span>
                    {h.detail && <span className="block truncate text-[11px] text-muted-foreground">{h.detail}</span>}
                  </button>
                ))}
              </div>
            ) : null,
          )}
        </div>
      )}
    </div>
  );
}

/** A record id in the address opens its drawer, so search results and links land on the record. */
export function useOpenParam(): [string | null, (id: string | null) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() || '';
  return [params?.get('open') || null, (next) => router.replace(next ? `${pathname}?open=${next}` : pathname, { scroll: false })];
}
