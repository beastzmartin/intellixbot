'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Bell,
  Building2,
  KeyRound,
  Link2,
  LogIn,
  MailCheck,
  MonitorSmartphone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { accountApi, AccountSecurity } from '@/lib/api/account.api';
import { Notice } from '@/components/auth/AuthShell';
import { ProfileTab } from '@/components/account/ProfileTab';
import { LoginMethodsTab } from '@/components/account/LoginMethodsTab';
import { ConnectedTab, MfaTab, PasswordTab } from '@/components/account/SecurityTabs';
import { ActivityTab, InvitationsTab, SessionsTab, WorkspacesTab } from '@/components/account/AccessTabs';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const TABS = [
  { id: 'profile', label: 'My Profile', icon: User },
  { id: 'methods', label: 'Login Methods', icon: LogIn },
  { id: 'password', label: 'Password & Security', icon: KeyRound },
  { id: 'mfa', label: 'Two-Factor Authentication', icon: ShieldCheck },
  { id: 'sessions', label: 'Active Sessions', icon: MonitorSmartphone },
  { id: 'connected', label: 'Connected Accounts', icon: Link2 },
  { id: 'workspaces', label: 'My Workspaces', icon: Building2 },
  { id: 'invitations', label: 'Pending Invitations', icon: MailCheck },
  { id: 'notifications', label: 'Notification Preferences', icon: Bell },
  { id: 'activity', label: 'Security Activity', icon: Activity },
] as const;

type TabId = (typeof TABS)[number]['id'];

export default function AccountPage() {
  const { pendingInvitations, isExternalClientOnly, canUseWorkspaces } = useWorkspace();
  const [tab, setTab] = useState<TabId>('profile');
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSecurity(await accountApi.security());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your account.');
    }
  }, []);

  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(window.location.search);
      const frag = new URLSearchParams(window.location.hash.slice(1));
      const wanted = q.get('tab') || frag.get('tab');
      if (TABS.some((t) => t.id === wanted)) setTab(wanted as TabId);
      if (frag.get('connected') === 'google') setFlash('Google account connected.');
      if (window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}?tab=${wanted || 'profile'}`);
    };
    read();
    void reload();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, [reload]);

  const open = (id: TabId) => {
    setTab(id);
    setFlash(null);
    window.history.replaceState(null, '', `${window.location.pathname}?tab=${id}`);
  };

  const props = security ? { security, reload } : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Account settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            One account across every workspace. Job titles and managers are set by each workspace and are not changed here.
          </p>
        </div>
        {isExternalClientOnly && (
          <Link href="/client-portal">
            <Button variant="outline" size="sm">
              Back to client portal
            </Button>
          </Link>
        )}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <nav aria-label="Account settings" className="-mx-4 flex shrink-0 gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:w-60 lg:flex-col lg:overflow-visible lg:px-0">
          {TABS.filter((t) => t.id !== 'workspaces' || canUseWorkspaces).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => open(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={cn(
                'flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-left text-sm transition-colors',
                tab === t.id
                  ? 'bg-primary/10 font-semibold text-primary'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <t.icon className="h-4 w-4 shrink-0" aria-hidden />
              {t.label}
              {t.id === 'invitations' && pendingInvitations.length > 0 && (
                <span className="ml-auto rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">
                  {pendingInvitations.length}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1 space-y-4">
          {flash && <Notice tone="success">{flash}</Notice>}
          {error && <Notice>{error}</Notice>}
          {tab === 'profile' && <ProfileTab />}
          {tab === 'methods' && props && <LoginMethodsTab {...props} />}
          {tab === 'password' && props && <PasswordTab {...props} />}
          {tab === 'mfa' && props && <MfaTab {...props} />}
          {tab === 'sessions' && <SessionsTab />}
          {tab === 'connected' && props && <ConnectedTab {...props} />}
          {tab === 'workspaces' && canUseWorkspaces && <WorkspacesTab />}
          {tab === 'invitations' && <InvitationsTab />}
          {tab === 'notifications' && (
            <div className="rounded-2xl border border-border bg-surface p-6">
              <h2 className="text-base font-semibold">Notification preferences</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose which updates reach you and when. Security alerts are always sent to your verified contacts.
              </p>
              <Link href="/settings?tab=notifications">
                <Button className="mt-4" size="sm" variant="outline">
                  Manage notifications
                </Button>
              </Link>
            </div>
          )}
          {tab === 'activity' && <ActivityTab />}
        </div>
      </div>
    </div>
  );
}
