'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserX,
  Wifi,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { ManagedIntegrationProvider } from '@/lib/admin/integrations';
import { label, num, when } from '@/lib/admin/format';
import { useAdminAccess } from '../AdminShell';
import {
  ActionDialog,
  Check,
  Choice,
  DataTable,
  Drawer,
  Facts,
  Field,
  LoadState,
  PageHeader,
  Panel,
  PlainTable,
  Row,
  Stat,
  Status,
  Tabs,
  adminSend,
  useAdmin,
} from '../kit';

type AuthAdminTab = 'policy' | 'providers' | 'logs';

interface AuthSettingsPayload {
  settings: Record<string, unknown>;
  providers: {
    googleOAuth: ManagedIntegrationProvider | null;
    whatsappOtp: ManagedIntegrationProvider | null;
    emailSmtp: ManagedIntegrationProvider | null;
  };
  envFallbacks: {
    googleOAuthEnvConfigured: boolean;
    whatsappEnvConfigured: boolean;
    emailEnvConfigured: boolean;
  };
}

interface AuthLogSummary {
  total24h: number;
  failedLogins24h: number;
  suspiciousEvents7d: number;
  suspendedUsers: number;
  unverifiedPhoneUsers: number;
  activeSessions: number;
  topFailingIps: Array<{ ipAddress: string; count: number }>;
}

interface AuthLogsResponse {
  items: Row[];
  meta: { total: number; page: number; limit: number; totalPages: number };
  summary: AuthLogSummary;
}

const DEFAULTS: Record<string, unknown> = {
  'auth.methods.googleEnabled': true,
  'auth.methods.passwordEnabled': true,
  'auth.methods.whatsappOtpEnabled': true,
  'auth.methods.emailOtpEnabled': true,
  'saas.registrationEnabled': true,
  'saas.phoneOnlyRegistration': false,
  'auth.security.requirePhoneVerification': true,
  'auth.security.requireEmailVerification': true,
  'auth.security.requireRecentAuthMinutes': 10,
  'auth.security.maxFailedAttempts': 5,
  'auth.security.lockoutMinutes': 15,
  'auth.password.minLength': 10,
  'auth.password.requireUppercase': false,
  'auth.password.requireNumber': false,
  'auth.password.requireSpecial': false,
  'auth.password.breachCheckEnabled': false,
  'auth.otp.expirySeconds': 300,
  'auth.otp.resendCooldownSeconds': 60,
  'auth.otp.maxAttempts': 5,
  'auth.session.accessTtlSeconds': 900,
  'auth.session.refreshTtlSeconds': 2592000,
  'auth.session.shortTtlSeconds': 43200,
  'auth.session.absoluteTtlSeconds': 7776000,
  'auth.session.maxConcurrentSessions': null,
};

function boolVal(src: Record<string, unknown>, key: string): boolean {
  const v = src[key];
  return typeof v === 'boolean' ? v : Boolean(DEFAULTS[key]);
}

function numStr(src: Record<string, unknown>, key: string): string {
  const v = src[key];
  if (v === null) return '';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  const d = DEFAULTS[key];
  return typeof d === 'number' ? String(d) : '';
}

function SecretInput({
  labelText,
  value,
  onChange,
  hasStoredSecret,
  hintMasked,
  helpText,
}: {
  labelText: string;
  value: string;
  onChange: (next: string) => void;
  hasStoredSecret?: boolean;
  hintMasked?: string;
  helpText?: string;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {labelText}
        </label>
        {hasStoredSecret && hintMasked && (
          <span className="font-mono text-xs text-muted-foreground">Saved: {hintMasked}</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={hasStoredSecret ? 'Leave blank to keep existing encrypted value' : 'Enter value'}
          autoComplete="off"
          spellCheck={false}
          className="h-10 w-full rounded-xl border border-border bg-input px-3 font-mono text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/30"
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          aria-label={`${show ? 'Hide' : 'Show'} ${labelText}`}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground hover:bg-surface-hover hover:text-foreground"
        >
          {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {helpText && <p className="text-xs text-muted-foreground">{helpText}</p>}
    </div>
  );
}

function ProviderBadge({ status }: { status?: string | null }) {
  if (status === 'CONNECTED') {
    return (
      <Badge variant="success" className="gap-1">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Connected
      </Badge>
    );
  }
  if (status === 'CONFIGURED') return <Badge variant="default">Configured</Badge>;
  if (status === 'FAILED') {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" aria-hidden="true" />
        Failed
      </Badge>
    );
  }
  return <Badge variant="secondary">Disabled</Badge>;
}

export function AuthenticationPage() {
  const me = useAdminAccess();
  const canManageSettings = me.can('settings.manage');
  const canManageIntegrations = me.can('integrations.manage');
  const canManageUsers = me.can('users.manage');

  const { data, error, loading, reload } = useAdmin<AuthSettingsPayload>('/auth-settings');
  const [tab, setTab] = useState<AuthAdminTab>('policy');
  const [banner, setBanner] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Policy draft
  const [draft, setDraft] = useState<Record<string, unknown> | null>(null);
  const [confirmSavePolicy, setConfirmSavePolicy] = useState(false);

  // Provider drawer / test state
  const [editingKey, setEditingKey] = useState<'GOOGLE_OAUTH' | 'INTELLIX_WHATSAPP' | 'TRANSACTIONAL_EMAIL_SMTP' | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [toggleTarget, setToggleTarget] = useState<{ provider: ManagedIntegrationProvider; enabled: boolean } | null>(null);

  // Logs & monitoring
  const { data: logsOverview, reload: reloadLogsOverview } = useAdmin<AuthLogsResponse>(
    tab === 'logs' ? '/auth-logs?limit=1' : null,
  );
  const logsSummary = logsOverview?.summary || null;
  const [logFilterSuspicious, setLogFilterSuspicious] = useState<'all' | 'suspicious'>('all');
  const [selectedEvent, setSelectedEvent] = useState<Row | null>(null);
  const [logsReloadKey, setLogsReloadKey] = useState(0);
  const [userAction, setUserAction] = useState<{
    kind: 'revoke-sessions' | 'suspend' | 'reactivate';
    user: { id: string; displayName?: string; email?: string; phoneNumber?: string };
  } | null>(null);

  useEffect(() => {
    if (data?.settings && !draft) {
      setDraft({ ...DEFAULTS, ...data.settings });
    }
  }, [data, draft]);

  const current = useMemo(() => ({ ...DEFAULTS, ...(data?.settings || {}), ...(draft || {}) }), [data, draft]);

  const dirtyValues = useMemo(() => {
    if (!data?.settings || !draft) return {};
    const changed: Record<string, unknown> = {};
    for (const key of Object.keys(DEFAULTS)) {
      if (draft[key] !== undefined && draft[key] !== (data.settings[key] ?? DEFAULTS[key])) {
        changed[key] = draft[key];
      }
    }
    return changed;
  }, [data, draft]);

  const dirtyCount = Object.keys(dirtyValues).length;

  const setBool = (key: string, val: boolean) => {
    setDraft((prev) => ({ ...(prev || current), [key]: val }));
  };

  const setNumInput = (key: string, raw: string, nullable = false) => {
    const trimmed = raw.trim();
    if (nullable && trimmed === '') {
      setDraft((prev) => ({ ...(prev || current), [key]: null }));
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    setDraft((prev) => ({
      ...(prev || current),
      [key]: Number.isFinite(parsed) ? parsed : raw,
    }));
  };

  const buildPolicyPayload = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(dirtyValues)) {
      if (key === 'auth.session.maxConcurrentSessions' && (val === '' || val === null)) {
        out[key] = null;
      } else if (typeof DEFAULTS[key] === 'number' || key === 'auth.session.maxConcurrentSessions') {
        const n = typeof val === 'number' ? val : Number.parseInt(String(val), 10);
        if (!Number.isInteger(n)) {
          throw new Error(`"${key}" must be a whole number.`);
        }
        out[key] = n;
      } else {
        out[key] = val;
      }
    }
    return out;
  };

  const handleTestProvider = async (key: string) => {
    setTestingKey(key);
    setBanner(null);
    try {
      const res = await adminSend<{ ok: boolean; message: string }>('POST', `/integrations/managed/${key}/test`, {});
      setBanner({
        tone: res.ok ? 'success' : 'error',
        text: res.message || (res.ok ? 'Connection check succeeded.' : 'Connection check failed.'),
      });
      await reload();
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingKey(null);
    }
  };

  const providerCards = useMemo(() => {
    if (!data) return [];
    return [
      {
        key: 'GOOGLE_OAUTH' as const,
        title: 'Google OAuth 2.0 / OpenID Connect',
        subtitle: 'Web OAuth authorization code + PKCE and native mobile ID token verification.',
        provider: data.providers.googleOAuth,
        envFallback: data.envFallbacks.googleOAuthEnvConfigured,
      },
      {
        key: 'INTELLIX_WHATSAPP' as const,
        title: 'WhatsApp OTP (IntellixAPI)',
        subtitle: 'Mandatory mobile verification and WhatsApp OTP sign-in delivery gateway.',
        provider: data.providers.whatsappOtp,
        envFallback: data.envFallbacks.whatsappEnvConfigured,
      },
      {
        key: 'TRANSACTIONAL_EMAIL_SMTP' as const,
        title: 'Transactional Email & Email OTP',
        subtitle: 'Email verification codes, security alerts, and workspace invitations.',
        provider: data.providers.emailSmtp,
        envFallback: data.envFallbacks.emailEnvConfigured,
      },
    ];
  }, [data]);

  const activeProviderForEdit =
    editingKey === 'GOOGLE_OAUTH'
      ? data?.providers.googleOAuth
      : editingKey === 'INTELLIX_WHATSAPP'
        ? data?.providers.whatsappOtp
        : editingKey === 'TRANSACTIONAL_EMAIL_SMTP'
          ? data?.providers.emailSmtp
          : null;

  return (
    <>
      <PageHeader
        title="Authentication & Auth Providers"
        hint="Global sign-in methods, mandatory WhatsApp mobile verification rules, password and session policies, encrypted provider credentials, and authentication telemetry."
        actions={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void reload();
              if (tab === 'logs') void reloadLogsOverview();
              setLogsReloadKey((k) => k + 1);
            }}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {banner && (
        <div className="mb-5">
          <Notice tone={banner.tone}>{banner.text}</Notice>
        </div>
      )}

      <div className="mb-6">
        <Tabs
          tabs={[
            ['policy', 'Sign-In & Security Policies'],
            ['providers', 'Providers & Credentials'],
            ['logs', 'Auth Logs & Monitoring'],
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab !== 'logs' && (
        <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
          {data && tab === 'policy' && (
            <div className="space-y-6">
              <Panel
                title="Enabled Authentication Methods & Mandatory Phone Verification"
                hint="Disabling a sign-in method blocks new sign-ins on that channel immediately across web and mobile APIs."
                actions={
                  canManageSettings && dirtyCount > 0 ? (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setDraft({ ...DEFAULTS, ...data.settings })}
                      >
                        Discard ({dirtyCount})
                      </Button>
                      <Button type="button" size="sm" onClick={() => setConfirmSavePolicy(true)}>
                        Save Policy Changes
                      </Button>
                    </div>
                  ) : null
                }
              >
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-3 rounded-xl border border-border bg-background/50 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Authentication Channels
                    </h3>
                    <Check
                      name="Continue with Google (OAuth 2.0 / OIDC)"
                      hint="Allow Google web and native mobile sign-in when Google OAuth credentials are configured."
                      checked={boolVal(current, 'auth.methods.googleEnabled')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.methods.googleEnabled', v)}
                    />
                    <Check
                      name="Email & Password Sign-In"
                      hint="Allow users to register and sign in with verified email + password."
                      checked={boolVal(current, 'auth.methods.passwordEnabled')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.methods.passwordEnabled', v)}
                    />
                    <Check
                      name="Mobile Number + WhatsApp OTP Sign-In"
                      hint="Allow direct WhatsApp OTP sign-in and verification via IntellixAPI."
                      checked={boolVal(current, 'auth.methods.whatsappOtpEnabled')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.methods.whatsappOtpEnabled', v)}
                    />
                    <Check
                      name="Email OTP Sign-In"
                      hint="Allow one-time passcodes delivered to verified email addresses."
                      checked={boolVal(current, 'auth.methods.emailOtpEnabled')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.methods.emailOtpEnabled', v)}
                    />
                  </div>

                  <div className="space-y-3 rounded-xl border border-border bg-background/50 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Registration &amp; Verification Gates
                    </h3>
                    <Check
                      name="Allow Self-Service Account Registration"
                      hint="When turned off, only invited or admin-created accounts can join."
                      checked={boolVal(current, 'saas.registrationEnabled')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('saas.registrationEnabled', v)}
                    />
                    <Check
                      name="Enforce Mandatory WhatsApp Mobile Verification"
                      hint="Require verified mobile numbers before granting sessions or workspace access to internal users."
                      checked={boolVal(current, 'auth.security.requirePhoneVerification')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.security.requirePhoneVerification', v)}
                    />
                    <Check
                      name="Require Email Verification on Email Signup"
                      hint="Send and verify an email OTP before provisioning email + password accounts."
                      checked={boolVal(current, 'auth.security.requireEmailVerification')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('auth.security.requireEmailVerification', v)}
                    />
                    <Check
                      name="Phone-Only Registration Mode"
                      hint="Disable email/Google registration UI when restricting onboarding strictly to WhatsApp numbers."
                      checked={boolVal(current, 'saas.phoneOnlyRegistration')}
                      disabled={!canManageSettings}
                      onChange={(v) => setBool('saas.phoneOnlyRegistration', v)}
                    />
                  </div>
                </div>
              </Panel>

              <div className="grid gap-6 lg:grid-cols-2">
                <Panel
                  title="Password Complexity & Lockout Rules"
                  hint="Applied dynamically to registration, password creation, and password resets."
                >
                  <div className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field
                        name="Minimum Password Length"
                        type="number"
                        hint="8 to 64 characters (recommended 10+)."
                        disabled={!canManageSettings}
                        value={numStr(current, 'auth.password.minLength')}
                        onChange={(v) => setNumInput('auth.password.minLength', v)}
                      />
                      <Field
                        name="Recent Re-Auth Window (minutes)"
                        type="number"
                        hint="1 to 60 minutes before sensitive changes require fresh auth."
                        disabled={!canManageSettings}
                        value={numStr(current, 'auth.security.requireRecentAuthMinutes')}
                        onChange={(v) => setNumInput('auth.security.requireRecentAuthMinutes', v)}
                      />
                      <Field
                        name="Failed Login Threshold"
                        type="number"
                        hint="3 to 20 wrong passwords before temporary lockout."
                        disabled={!canManageSettings}
                        value={numStr(current, 'auth.security.maxFailedAttempts')}
                        onChange={(v) => setNumInput('auth.security.maxFailedAttempts', v)}
                      />
                      <Field
                        name="Lockout Duration (minutes)"
                        type="number"
                        hint="1 to 1440 minutes."
                        disabled={!canManageSettings}
                        value={numStr(current, 'auth.security.lockoutMinutes')}
                        onChange={(v) => setNumInput('auth.security.lockoutMinutes', v)}
                      />
                    </div>
                    <div className="space-y-2.5 border-t border-border pt-3">
                      <Check
                        name="Require at least one uppercase letter"
                        checked={boolVal(current, 'auth.password.requireUppercase')}
                        disabled={!canManageSettings}
                        onChange={(v) => setBool('auth.password.requireUppercase', v)}
                      />
                      <Check
                        name="Require at least one number"
                        checked={boolVal(current, 'auth.password.requireNumber')}
                        disabled={!canManageSettings}
                        onChange={(v) => setBool('auth.password.requireNumber', v)}
                      />
                      <Check
                        name="Require at least one symbol / special character"
                        checked={boolVal(current, 'auth.password.requireSpecial')}
                        disabled={!canManageSettings}
                        onChange={(v) => setBool('auth.password.requireSpecial', v)}
                      />
                      <Check
                        name="Check passwords against HIBP breached ranges (k-anonymity)"
                        hint="Only the first 5 characters of a SHA-1 digest are sent to the API."
                        checked={boolVal(current, 'auth.password.breachCheckEnabled')}
                        disabled={!canManageSettings}
                        onChange={(v) => setBool('auth.password.breachCheckEnabled', v)}
                      />
                    </div>
                  </div>
                </Panel>

                <Panel
                  title="OTP & Session Lifecycle Policies"
                  hint="Governs one-time passcode TTLs, cooldowns, token lifetimes, and concurrent session caps."
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      name="OTP Expiry (seconds)"
                      type="number"
                      hint="60 to 1800s (default 300s)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.otp.expirySeconds')}
                      onChange={(v) => setNumInput('auth.otp.expirySeconds', v)}
                    />
                    <Field
                      name="OTP Resend Cooldown (seconds)"
                      type="number"
                      hint="15 to 600s (default 60s)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.otp.resendCooldownSeconds')}
                      onChange={(v) => setNumInput('auth.otp.resendCooldownSeconds', v)}
                    />
                    <Field
                      name="Max OTP Verification Attempts"
                      type="number"
                      hint="3 to 15 tries per code."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.otp.maxAttempts')}
                      onChange={(v) => setNumInput('auth.otp.maxAttempts', v)}
                    />
                    <Field
                      name="Max Concurrent Sessions per User"
                      type="number"
                      placeholder="Unlimited"
                      hint="Blank for unlimited, or 1–50 devices (oldest revoked)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.session.maxConcurrentSessions')}
                      onChange={(v) => setNumInput('auth.session.maxConcurrentSessions', v, true)}
                    />
                    <Field
                      name="Access Token TTL (seconds)"
                      type="number"
                      hint="300 to 86400s (default 900s)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.session.accessTtlSeconds')}
                      onChange={(v) => setNumInput('auth.session.accessTtlSeconds', v)}
                    />
                    <Field
                      name="Refresh Idle TTL (seconds)"
                      type="number"
                      hint="3600 to 31536000s (default 30 days)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.session.refreshTtlSeconds')}
                      onChange={(v) => setNumInput('auth.session.refreshTtlSeconds', v)}
                    />
                    <Field
                      name="Short Session TTL (seconds)"
                      type="number"
                      hint="Used when 'Keep me signed in' is off."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.session.shortTtlSeconds')}
                      onChange={(v) => setNumInput('auth.session.shortTtlSeconds', v)}
                    />
                    <Field
                      name="Absolute Session Max Age (seconds)"
                      type="number"
                      hint="86400 to 31536000s (default 90 days)."
                      disabled={!canManageSettings}
                      value={numStr(current, 'auth.session.absoluteTtlSeconds')}
                      onChange={(v) => setNumInput('auth.session.absoluteTtlSeconds', v)}
                    />
                  </div>
                </Panel>
              </div>
            </div>
          )}

          {data && tab === 'providers' && (
            <div className="space-y-6">
              <Notice tone="info">
                Runtime credentials saved here are encrypted with AES-256-GCM at rest and automatically override <code>.env</code> fallbacks without restarting the backend. Secrets are never sent back to browsers.
              </Notice>

              <div className="space-y-4">
                {providerCards.map((card) => {
                  const p = card.provider;
                  return (
                    <Panel
                      key={card.key}
                      title={card.title}
                      hint={card.subtitle}
                      actions={<ProviderBadge status={p?.status} />}
                    >
                      <div className="space-y-4">
                        <Facts
                          items={[
                            ['Runtime Record', p ? `${p.isEnabled ? 'Enabled' : 'Disabled'} (${p.completenessPercent ?? 0}% complete)` : 'Not seeded yet'],
                            ['Environment Fallback', card.envFallback ? 'Present in process env' : 'Not set in env'],
                            ['Last Tested', p?.lastTestedAt ? when(p.lastTestedAt) : 'Never'],
                            ['Last Verified', p?.lastConnectedAt ? when(p.lastConnectedAt) : '—'],
                            ...(card.key === 'GOOGLE_OAUTH'
                              ? ([
                                  ['Web Client ID', p?.config?.clientId || 'Not configured'],
                                  ['Callback Redirect URI', p?.config?.redirectUri || 'Not configured'],
                                  ['Client Secret', p?.hasCredentials?.clientSecret ? `Encrypted (${p.credentialHints?.clientSecret})` : 'Not set'],
                                  ['Mobile Client IDs', [p?.config?.androidClientId && 'Android', p?.config?.iosClientId && 'iOS'].filter(Boolean).join(', ') || 'None configured'],
                                ] as Array<[string, React.ReactNode]>)
                              : card.key === 'INTELLIX_WHATSAPP'
                                ? ([
                                    ['API Base URL', p?.config?.apiUrl || 'Not set'],
                                    ['Phone Number ID', p?.config?.phoneNumberId || 'Not set'],
                                    ['OTP Template', `${p?.config?.authTemplate || 'authentication_template'} (${p?.config?.templateLanguage || 'en'})`],
                                    ['Bearer Token', p?.hasCredentials?.accessToken ? `Encrypted (${p.credentialHints?.accessToken})` : 'Not set'],
                                  ] as Array<[string, React.ReactNode]>)
                                : ([
                                    ['Transport Mode', p?.config?.transportMode || 'SMTP'],
                                    ['Endpoint / Host', p?.config?.transportMode === 'HTTP_API' ? (p?.config?.apiUrl || 'Not set') : `${p?.config?.smtpHost || 'Not set'}:${p?.config?.smtpPort || 587}`],
                                    ['Sender', p?.config?.senderEmail ? `${p?.config?.senderName || 'IntellixBot'} <${p.config.senderEmail}>` : 'Not set'],
                                    ['Stored Secret', p?.config?.transportMode === 'HTTP_API' ? (p?.hasCredentials?.apiKey ? `Encrypted (${p.credentialHints?.apiKey})` : 'Not set') : (p?.hasCredentials?.smtpPassword ? `Encrypted (${p.credentialHints?.smtpPassword})` : 'Optional / Not set')],
                                  ] as Array<[string, React.ReactNode]>)),
                          ]}
                        />
                        {p?.lastError && (
                          <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                            Last diagnostic error: {p.lastError}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                          {canManageIntegrations && (
                            <Button type="button" size="sm" onClick={() => setEditingKey(card.key)}>
                              <KeyRound className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              Configure Credentials
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            loading={testingKey === card.key}
                            disabled={!canManageIntegrations || !p}
                            onClick={() => void handleTestProvider(card.key)}
                          >
                            <Wifi className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Test Connection
                          </Button>
                          {canManageIntegrations && p && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setToggleTarget({ provider: p, enabled: !p.isEnabled })}
                            >
                              {p.isEnabled ? 'Disable Provider' : 'Enable Provider'}
                            </Button>
                          )}
                        </div>
                      </div>
                    </Panel>
                  );
                })}
              </div>
            </div>
          )}
        </LoadState>
      )}

      {tab === 'logs' && (
        <div className="space-y-6">
          {logsSummary && (
            <>
              <section className="rounded-2xl border border-border bg-surface px-5 py-3" aria-label="Authentication Telemetry">
                <dl className="grid grid-cols-2 gap-x-6 sm:grid-cols-3 lg:grid-cols-6">
                  <Stat name="Auth Events (24h)" value={num(logsSummary.total24h)} />
                  <Stat name="Failed Logins (24h)" value={num(logsSummary.failedLogins24h)} />
                  <Stat name="Suspicious Events (7d)" value={num(logsSummary.suspiciousEvents7d)} />
                  <Stat name="Active Sessions" value={num(logsSummary.activeSessions)} />
                  <Stat name="Unverified Phones" value={num(logsSummary.unverifiedPhoneUsers)} />
                  <Stat name="Suspended Accounts" value={num(logsSummary.suspendedUsers)} />
                </dl>
              </section>

              {logsSummary.topFailingIps.length > 0 && (
                <Panel title="Top Failing Source IPs (Last 7 Days)">
                  <div className="flex flex-wrap gap-2">
                    {logsSummary.topFailingIps.map((row) => (
                      <div
                        key={row.ipAddress}
                        className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
                      >
                        <ShieldAlert className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                        <span className="font-mono font-medium">{row.ipAddress}</span>
                        <span className="text-muted-foreground tabular-nums">{num(row.count)} failures</span>
                      </div>
                    ))}
                  </div>
                </Panel>
              )}
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={logFilterSuspicious === 'all' ? 'primary' : 'secondary'}
                onClick={() => { setLogFilterSuspicious('all'); setLogsReloadKey((k) => k + 1); }}
              >
                All Security Events
              </Button>
              <Button
                type="button"
                size="sm"
                variant={logFilterSuspicious === 'suspicious' ? 'primary' : 'secondary'}
                onClick={() => { setLogFilterSuspicious('suspicious'); setLogsReloadKey((k) => k + 1); }}
              >
                <AlertTriangle className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Suspicious / Failed Only
              </Button>
            </div>
          </div>

          <DataTable
            key={logFilterSuspicious}
            path="/auth-logs"
            params={logFilterSuspicious === 'suspicious' ? { suspicious: 'true' } : {}}
            reloadKey={logsReloadKey}
            filters={[
              {
                key: 'result',
                name: 'Any outcome',
                options: [
                  ['SUCCESS', 'Succeeded'],
                  ['FAILURE', 'Failed'],
                ],
              },
              {
                key: 'type',
                name: 'Any event type',
                options: [
                  ['LOGIN_SUCCESS', 'Signed in'],
                  ['LOGIN_FAILED', 'Failed sign-in'],
                  ['MFA_FAILED', 'Failed MFA'],
                  ['REFRESH_TOKEN_REUSE', 'Refresh reuse'],
                  ['PHONE_GATE_VERIFIED', 'Phone gate verified'],
                  ['REGISTRATION_PHONE_VERIFIED', 'Signup phone verified'],
                  ['GOOGLE_CONNECTED', 'Google linked'],
                  ['PASSWORD_RESET', 'Password reset'],
                  ['SUSPICIOUS_LOGIN_BLOCKED', 'Suspicious blocked'],
                ],
              },
            ]}
            pick={(res: AuthLogsResponse) => ({ items: res.items, meta: res.meta })}
            onRow={setSelectedEvent}
            empty="No authentication events recorded yet."
            columns={[
              {
                key: 'type',
                name: 'Event',
                render: (e) => (
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{label(e.type)}</span>
                    {e.suspicious && (
                      <Badge variant="destructive" className="text-[10px]">
                        Flagged
                      </Badge>
                    )}
                  </div>
                ),
              },
              {
                key: 'user',
                name: 'Account',
                render: (e) =>
                  e.user ? (
                    <div className="min-w-0">
                      <div className="truncate font-medium">{e.user.displayName || 'Unnamed'}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {e.user.email || e.user.phoneNumber || e.user.id}
                      </div>
                    </div>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  ),
              },
              { key: 'result', name: 'Result', render: (e) => <Status value={e.result} /> },
              { key: 'ipAddress', name: 'IP Address', render: (e) => <span className="font-mono text-xs">{e.ipAddress || '—'}</span> },
              { key: 'createdAt', name: 'Time', render: (e) => when(e.createdAt) },
            ]}
          />
        </div>
      )}

      {confirmSavePolicy && (
        <ActionDialog
          title="Save Global Authentication Policies"
          description={`Applying ${dirtyCount} change${dirtyCount === 1 ? '' : 's'} immediately across web and mobile endpoints.`}
          confirm="Save Changes"
          onClose={() => setConfirmSavePolicy(false)}
          onConfirm={async (reason) => {
            const payload = buildPolicyPayload();
            const updated = await adminSend<AuthSettingsPayload>('PUT', '/auth-settings', {
              values: payload,
              reason,
            });
            setDraft({ ...DEFAULTS, ...(updated?.settings || {}) });
            setBanner({ tone: 'success', text: 'Global authentication policies saved and active.' });
            await reload();
          }}
        />
      )}

      {toggleTarget && (
        <ActionDialog
          title={`${toggleTarget.enabled ? 'Enable' : 'Disable'} ${toggleTarget.provider.name}`}
          description={
            toggleTarget.enabled
              ? 'This provider will be used immediately by the authentication runtime.'
              : 'Disabling a managed runtime integration falls back to .env configuration if present.'
          }
          confirm={toggleTarget.enabled ? 'Enable' : 'Disable'}
          danger={!toggleTarget.enabled}
          onClose={() => setToggleTarget(null)}
          onConfirm={async (reason) => {
            await adminSend('PATCH', `/integrations/managed/${toggleTarget.provider.key}/toggle`, {
              enabled: toggleTarget.enabled,
              reason,
            });
            setBanner({
              tone: 'success',
              text: `${toggleTarget.provider.name} is now ${toggleTarget.enabled ? 'enabled' : 'disabled'}.`,
            });
            await reload();
          }}
        />
      )}

      {activeProviderForEdit && (
        <AuthProviderDrawer
          provider={activeProviderForEdit}
          onClose={() => setEditingKey(null)}
          onSaved={async (msg) => {
            setEditingKey(null);
            setBanner({ tone: 'success', text: msg });
            await reload();
          }}
        />
      )}

      {selectedEvent && (
        <Drawer
          title={label(selectedEvent.type)}
          subtitle={<Status value={selectedEvent.result} />}
          onClose={() => setSelectedEvent(null)}
        >
          <Facts
            items={[
              ['Event ID', selectedEvent.id],
              ['Timestamp', when(selectedEvent.createdAt)],
              ['IP Address', selectedEvent.ipAddress || '—'],
              ['Session ID', selectedEvent.sessionId || '—'],
              ['User Agent', selectedEvent.userAgent || '—'],
              ['Account Name', selectedEvent.user?.displayName || '—'],
              ['Email', selectedEvent.user?.email || '—'],
              ['Phone', selectedEvent.user?.phoneNumber || '—'],
              ['Account Status', selectedEvent.user?.status ? <Status value={selectedEvent.user.status} /> : '—'],
              ['Phone Verified', selectedEvent.user ? (selectedEvent.user.phoneVerified ? 'Yes' : 'No') : '—'],
            ]}
          />
          {selectedEvent.metadata && (
            <Panel title="Event Metadata">
              <pre className="overflow-x-auto text-xs">{JSON.stringify(selectedEvent.metadata, null, 2)}</pre>
            </Panel>
          )}
          {canManageUsers && selectedEvent.user && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setUserAction({ kind: 'revoke-sessions', user: selectedEvent.user })}
              >
                <Lock className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Revoke All Sessions
              </Button>
              {selectedEvent.user.status === 'SUSPENDED' ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setUserAction({ kind: 'reactivate', user: selectedEvent.user })}
                >
                  <ShieldCheck className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Reactivate Account
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => setUserAction({ kind: 'suspend', user: selectedEvent.user })}
                >
                  <UserX className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Suspend Account
                </Button>
              )}
            </div>
          )}
        </Drawer>
      )}

      {userAction && (
        <ActionDialog
          title={
            userAction.kind === 'revoke-sessions'
              ? `Revoke sessions for ${userAction.user.displayName || 'user'}`
              : userAction.kind === 'suspend'
                ? `Suspend ${userAction.user.displayName || 'user'}`
                : `Reactivate ${userAction.user.displayName || 'user'}`
          }
          description={
            userAction.kind === 'suspend'
              ? 'Immediately terminates every session and prevents sign-in across web and mobile.'
              : userAction.kind === 'revoke-sessions'
                ? 'Immediately logs the user out from every active device.'
                : 'Restores sign-in access for this account.'
          }
          confirm={
            userAction.kind === 'revoke-sessions'
              ? 'Revoke All'
              : userAction.kind === 'suspend'
                ? 'Suspend Account'
                : 'Reactivate'
          }
          danger={userAction.kind !== 'reactivate'}
          onClose={() => setUserAction(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/users/${userAction.user.id}/${userAction.kind}`, { reason });
            setSelectedEvent(null);
            setLogsReloadKey((k) => k + 1);
            void reloadLogsOverview();
            setBanner({
              tone: 'success',
              text:
                userAction.kind === 'revoke-sessions'
                  ? 'All active sessions revoked.'
                  : userAction.kind === 'suspend'
                    ? 'Account suspended across the platform.'
                    : 'Account reactivated.',
            });
          }}
        />
      )}
    </>
  );
}

function AuthProviderDrawer({
  provider,
  onClose,
  onSaved,
}: {
  provider: ManagedIntegrationProvider;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const isGoogle = provider.key === 'GOOGLE_OAUTH';
  const isWhatsApp = provider.key === 'INTELLIX_WHATSAPP';
  const isEmail = provider.key === 'TRANSACTIONAL_EMAIL_SMTP';
  const cfg = provider.config || {};

  const [name, setName] = useState(provider.name);
  const [isEnabled, setIsEnabled] = useState(provider.isEnabled);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Google fields
  const [clientId, setClientId] = useState(String(cfg.clientId || ''));
  const [redirectUri, setRedirectUri] = useState(String(cfg.redirectUri || ''));
  const [androidClientId, setAndroidClientId] = useState(String(cfg.androidClientId || ''));
  const [iosClientId, setIosClientId] = useState(String(cfg.iosClientId || ''));
  const [scopes, setScopes] = useState(String(cfg.scopes || 'openid email profile'));
  const [clientSecret, setClientSecret] = useState('');

  // WhatsApp fields
  const [waApiUrl, setWaApiUrl] = useState(String(cfg.apiUrl || 'https://crmapi.intellixapi.com/api/meta'));
  const [waApiVersion, setWaApiVersion] = useState(String(cfg.apiVersion || 'v19.0'));
  const [phoneNumberId, setPhoneNumberId] = useState(String(cfg.phoneNumberId || ''));
  const [authTemplate, setAuthTemplate] = useState(String(cfg.authTemplate || 'authentication_template'));
  const [templateLanguage, setTemplateLanguage] = useState(String(cfg.templateLanguage || 'en'));
  const [timeoutMs, setTimeoutMs] = useState(String(cfg.timeoutMs || '10000'));
  const [waAccessToken, setWaAccessToken] = useState('');

  // Email fields
  const [transportMode, setTransportMode] = useState(String(cfg.transportMode || 'SMTP').toUpperCase());
  const [smtpHost, setSmtpHost] = useState(String(cfg.smtpHost || ''));
  const [smtpPort, setSmtpPort] = useState(String(cfg.smtpPort || '587'));
  const [encryptionMode, setEncryptionMode] = useState(String(cfg.encryptionMode || 'STARTTLS'));
  const [username, setUsername] = useState(String(cfg.username || ''));
  const [senderEmail, setSenderEmail] = useState(String(cfg.senderEmail || ''));
  const [senderName, setSenderName] = useState(String(cfg.senderName || 'IntellixBot'));
  const [replyToEmail, setReplyToEmail] = useState(String(cfg.replyToEmail || ''));
  const [emailApiUrl, setEmailApiUrl] = useState(String(cfg.apiUrl || ''));
  const [smtpPassword, setSmtpPassword] = useState('');
  const [emailApiKey, setEmailApiKey] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setError('Enter an audit reason of at least 5 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const config = isGoogle
        ? {
            clientId: clientId.trim(),
            redirectUri: redirectUri.trim(),
            androidClientId: androidClientId.trim(),
            iosClientId: iosClientId.trim(),
            scopes: scopes.trim() || 'openid email profile',
          }
        : isWhatsApp
          ? {
              apiUrl: waApiUrl.trim(),
              apiVersion: waApiVersion.trim() || 'v19.0',
              phoneNumberId: phoneNumberId.trim(),
              authTemplate: authTemplate.trim() || 'authentication_template',
              templateLanguage: templateLanguage.trim() || 'en',
              timeoutMs: Number.parseInt(timeoutMs, 10) || 10000,
            }
          : {
              transportMode,
              smtpHost: smtpHost.trim(),
              smtpPort: Number.parseInt(smtpPort, 10) || 587,
              encryptionMode,
              username: username.trim(),
              senderEmail: senderEmail.trim(),
              senderName: senderName.trim() || 'IntellixBot',
              replyToEmail: replyToEmail.trim(),
              apiUrl: emailApiUrl.trim(),
            };

      const credentials: Record<string, string> = {};
      if (isGoogle && clientSecret.trim()) credentials.clientSecret = clientSecret.trim();
      if (isWhatsApp && waAccessToken.trim()) credentials.accessToken = waAccessToken.trim();
      if (isEmail && transportMode === 'SMTP' && smtpPassword.trim()) credentials.smtpPassword = smtpPassword.trim();
      if (isEmail && transportMode === 'HTTP_API' && emailApiKey.trim()) credentials.apiKey = emailApiKey.trim();

      await adminSend('PUT', `/integrations/managed/${provider.key}`, {
        name: name.trim() || provider.name,
        isEnabled,
        config,
        credentials,
        rotateCredentials: Object.keys(credentials).length > 0,
        reason: reason.trim(),
      });
      await onSaved(`Updated ${provider.name} credentials securely.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save provider settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer title={`Configure ${provider.name}`} subtitle={provider.key} onClose={onClose}>
      {error && <Notice tone="error">{error}</Notice>}
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field name="Display Name" required value={name} onChange={setName} />
          <div className="flex items-end pb-2">
            <Check name="Provider Enabled" checked={isEnabled} onChange={setIsEnabled} />
          </div>
        </div>

        {isGoogle && (
          <>
            <Field name="Google OAuth Web Client ID" value={clientId} onChange={setClientId} placeholder="123456-abc.apps.googleusercontent.com" />
            <Field name="Callback Redirect URI" value={redirectUri} onChange={setRedirectUri} placeholder="https://api.yourdomain.com/api/v1/auth/google/callback" />
            <SecretInput
              labelText="Google OAuth Client Secret"
              value={clientSecret}
              onChange={setClientSecret}
              hasStoredSecret={provider.hasCredentials?.clientSecret}
              hintMasked={provider.credentialHints?.clientSecret}
              helpText="Encrypted with AES-256-GCM at rest."
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="Android Client ID (optional)" value={androidClientId} onChange={setAndroidClientId} />
              <Field name="iOS Client ID (optional)" value={iosClientId} onChange={setIosClientId} />
            </div>
            <Field name="OIDC Scopes" value={scopes} onChange={setScopes} />
          </>
        )}

        {isWhatsApp && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="IntellixAPI Base URL" value={waApiUrl} onChange={setWaApiUrl} />
              <Field name="Graph API Version" value={waApiVersion} onChange={setWaApiVersion} />
              <Field name="WhatsApp Phone Number ID" value={phoneNumberId} onChange={setPhoneNumberId} />
              <Field name="Request Timeout (ms)" type="number" value={timeoutMs} onChange={setTimeoutMs} />
              <Field name="Auth OTP Template" value={authTemplate} onChange={setAuthTemplate} />
              <Field name="Template Language" value={templateLanguage} onChange={setTemplateLanguage} />
            </div>
            <SecretInput
              labelText="IntellixAPI Bearer Access Token"
              value={waAccessToken}
              onChange={setWaAccessToken}
              hasStoredSecret={provider.hasCredentials?.accessToken}
              hintMasked={provider.credentialHints?.accessToken}
            />
          </>
        )}

        {isEmail && (
          <>
            <Choice
              name="Delivery Transport"
              value={transportMode}
              onChange={setTransportMode}
              options={[
                ['SMTP', 'SMTP Relay (TLS / STARTTLS)'],
                ['HTTP_API', 'Transactional HTTP API'],
              ]}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="Sender Email" value={senderEmail} onChange={setSenderEmail} placeholder="noreply@intellixbot.com" />
              <Field name="Sender Name" value={senderName} onChange={setSenderName} />
              <Field name="Reply-To Email (optional)" value={replyToEmail} onChange={setReplyToEmail} />
            </div>
            {transportMode === 'SMTP' ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field name="SMTP Host" value={smtpHost} onChange={setSmtpHost} placeholder="smtp.resend.com" />
                  <Field name="SMTP Port" type="number" value={smtpPort} onChange={setSmtpPort} />
                  <Choice
                    name="Encryption"
                    value={encryptionMode}
                    onChange={setEncryptionMode}
                    options={[
                      ['STARTTLS', 'STARTTLS (Port 587)'],
                      ['SSL_TLS', 'SSL / TLS (Port 465)'],
                      ['NONE', 'Plain (Not recommended)'],
                    ]}
                  />
                  <Field name="SMTP Username" value={username} onChange={setUsername} />
                </div>
                <SecretInput
                  labelText="SMTP Password / App Key"
                  value={smtpPassword}
                  onChange={setSmtpPassword}
                  hasStoredSecret={provider.hasCredentials?.smtpPassword}
                  hintMasked={provider.credentialHints?.smtpPassword}
                />
              </>
            ) : (
              <>
                <Field name="Transactional API URL" value={emailApiUrl} onChange={setEmailApiUrl} placeholder="https://api.example.com/email" />
                <SecretInput
                  labelText="Transactional API Key"
                  value={emailApiKey}
                  onChange={setEmailApiKey}
                  hasStoredSecret={provider.hasCredentials?.apiKey}
                  hintMasked={provider.credentialHints?.apiKey}
                />
              </>
            )}
          </>
        )}

        <Field
          name="Audit Reason"
          required
          rows={2}
          value={reason}
          onChange={setReason}
          hint="Recorded in the immutable platform audit log (minimum 5 characters)."
        />

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Encrypted Credentials
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
