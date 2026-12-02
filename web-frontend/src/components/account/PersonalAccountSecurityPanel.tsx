'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  KeyRound,
  Link2,
  LogIn,
  MonitorSmartphone,
  ShieldCheck,
} from 'lucide-react';
import { accountApi, AccountSecurity } from '@/lib/api/account.api';
import { Notice } from '@/components/auth/AuthShell';
import { LoginMethodsTab } from '@/components/account/LoginMethodsTab';
import { ConnectedTab, MfaTab, PasswordTab } from '@/components/account/SecurityTabs';
import { ActivityTab, SessionsTab } from '@/components/account/AccessTabs';
import { cn } from '@/lib/utils';

const SUB_TABS = [
  { id: 'methods', label: 'Identifiers & Methods', icon: LogIn },
  { id: 'password', label: 'Password', icon: KeyRound },
  { id: 'connected', label: 'Google Account', icon: Link2 },
  { id: 'mfa', label: 'Two-Factor (2FA)', icon: ShieldCheck },
  { id: 'sessions', label: 'Devices & Sessions', icon: MonitorSmartphone },
  { id: 'activity', label: 'Security Activity', icon: Activity },
] as const;

type SubTabId = (typeof SUB_TABS)[number]['id'];

export function PersonalAccountSecurityPanel() {
  const [subTab, setSubTab] = useState<SubTabId>('methods');
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSecurity(await accountApi.security());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load account security settings.');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <div className="space-y-4">
      {error && <Notice>{error}</Notice>}

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-surface p-1.5">
        {SUB_TABS.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {security && (
        <div>
          {subTab === 'methods' && <LoginMethodsTab security={security} reload={reload} />}
          {subTab === 'password' && <PasswordTab security={security} reload={reload} />}
          {subTab === 'connected' && <ConnectedTab security={security} reload={reload} />}
          {subTab === 'mfa' && <MfaTab security={security} reload={reload} />}
          {subTab === 'sessions' && <SessionsTab />}
          {subTab === 'activity' && <ActivityTab />}
        </div>
      )}
    </div>
  );
}
