'use client';

import React, { useState, useEffect } from 'react';
import {
  Settings,
  User,
  Moon,
  Sun,
  Shield,
  Building,
  Monitor,
  Check,
  Bell,
  Clock,
  Sliders,
  ArrowRight,
  Layers,
  Plug,
  CreditCard,
  AlertTriangle,
  Wallet,
  Wand2,
  Database,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { notificationsApi, QuietHours } from '@/lib/api/notifications.api';
import { saasApi } from '@/lib/api/saas.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { WorkspaceNotificationSettings } from '@/components/settings/WorkspaceNotificationSettings';
import { NotificationPreferencesTab } from '@/components/account/NotificationPreferencesTab';
import {
  DEFAULT_ACTIVE_WORKSPACE_MODULES,
  WORKSPACE_MODULE_CATALOG,
} from '@/lib/workspace/module-visibility';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { AiUsageBilling } from '@/components/settings/AiUsageBilling';
import { MyWorkplaceAdminConfigCard } from '@/components/workplace/MyWorkplaceAdminConfigCard';
import { useTheme } from '@/components/theme/ThemeProvider';
import { AccountSettingsLink, WorkspaceSignInPolicy } from '@/components/settings/WorkspaceSignInPolicy';
import { PersonalAccountSecurityPanel } from '@/components/account/PersonalAccountSecurityPanel';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Card as BaseCard, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';
import { HardDrive, Users as UsersIcon } from 'lucide-react';
import { PageHero, PremiumPage, ProgressTrack, SegmentedTabs, StatCard, gradientCta, premiumCard } from '@/components/premium/kit';
import { cn } from '@/lib/utils';

/** Settings cards use the shared premium surface. */
function Card({ className, ...props }: React.ComponentProps<typeof BaseCard>) {
  return <BaseCard className={cn(premiumCard, className)} {...props} />;
}

type SettingsTabId =
  | 'profile'
  | 'appearance'
  | 'security'
  | 'workspace'
  | 'modules'
  | 'integrations'
  | 'billing'
  | 'ai'
  | 'notifications';

export default function SettingsPage() {
  const { activeWorkspace, activeWorkspaceId, activePermissionMatrix, hasPermission, isModuleEnabled, refreshContext } = useWorkspace();
  // Same rule as the server: owner, or member type / role OWNER or ADMIN (managers are not admins here).
  const isWorkspaceAdmin =
    Boolean(activeWorkspace?.isOwner || activePermissionMatrix?.isOwner) ||
    ['OWNER', 'ADMIN'].includes(String(activePermissionMatrix?.memberType || '')) ||
    ['OWNER', 'ADMIN'].includes(String((activePermissionMatrix?.role as { key?: string } | null)?.key || ''));
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTabId>('profile');
  const [siteName, setSiteName] = useState('IntellixBot');
  useEffect(() => {
    saasApi.site().then((s) => s?.appName && setSiteName(s.appName), () => undefined);
  }, []);
  const [quietHours, setQuietHours] = useState<QuietHours>({
    enabled: false,
    startTime: '22:00',
    endTime: '08:00',
    daysOfWeek: [1, 2, 3, 4, 5],
    timezone: 'UTC',
    dndUntil: null,
  });
  const [catPreferences, setCatPreferences] = useState({
    TASK_ASSIGNED: true,
    MENTION: true,
    COMMENT: true,
    STATUS_CHANGE: true,
    DEPARTMENT_UPDATE: true,
    REMINDER: true,
  });
  const [notifSubView, setNotifSubView] = useState<'workspace' | 'personal'>('workspace');
  const [notificationSaved, setNotificationSaved] = useState(false);

  // Workspace Settings, Branding, Modules, Integrations, Billing state
  const [wsForm, setWsForm] = useState({
    name: '',
    description: '',
    companyName: '',
    industry: '',
    country: '',
    workspaceSize: '11-50',
    brandColor: '#4f46e5',
    logoUrl: '',
    contactEmail: '',
    contactPhone: '',
    address: '',
    timezone: 'Asia/Kolkata',
    currency: 'INR',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12H',
    workingDays: [1, 2, 3, 4, 5] as number[],
    workStartTime: '09:00',
    workEndTime: '18:00',
  });
  const [enabledModules, setEnabledModules] = useState<string[]>([]);
  const [moduleImpactWarnings, setModuleImpactWarnings] = useState<
    Array<{ moduleKey: string; message: string; impactedModules: string[] }>
  >([]);
  const [subscriptionData, setSubscriptionData] = useState<any>(null);
  const [wsSaving, setWsSaving] = useState(false);
  const [wsStatusMsg, setWsStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const rawTab = new URLSearchParams(window.location.search).get('tab');
      // AI notifications link to ?tab=ai-billing
      const paramTab = rawTab === 'ai-billing' ? 'ai' : rawTab;
      if (
        paramTab &&
        ['profile', 'notifications', 'appearance', 'security', 'workspace', 'modules', 'ai', 'integrations', 'billing'].includes(
          paramTab,
        )
      ) {
        setActiveTab(paramTab as SettingsTabId);
      }
    }
    notificationsApi.getQuietHours().then((qh) => {
      if (qh) setQuietHours(qh);
    }).catch(() => { });
  }, []);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    workspacesApi
      .getSettings(activeWorkspaceId)
      .then((res) => {
        const ws: any = res?.workspace || activeWorkspace || {};
        const st: any = res?.settings || {};
        setWsForm({
          name: ws.name || '',
          description: ws.description || '',
          companyName: ws.companyName || ws.businessName || '',
          industry: ws.industry || ws.industryType || '',
          country: ws.country || 'India',
          workspaceSize: ws.workspaceSize || '11-50',
          brandColor: ws.brandColor || ws.color || '#4f46e5',
          logoUrl: ws.logoUrl || '',
          contactEmail: ws.contactEmail || '',
          contactPhone: ws.contactPhone || '',
          address: ws.address || ws.businessAddress || '',
          timezone: ws.timezone || 'Asia/Kolkata',
          currency: ws.currency || 'INR',
          dateFormat: ws.dateFormat || 'DD/MM/YYYY',
          timeFormat: (ws.timeFormat || '12H').toUpperCase(),
          workingDays: Array.isArray(st.workingDays)
            ? st.workingDays.map((d: any) =>
              typeof d === 'number'
                ? d
                : ({ MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 0 }[String(d).toUpperCase()] ?? 1),
            )
            : [1, 2, 3, 4, 5],
          workStartTime: st.workStartTime || '09:00',
          workEndTime: st.workEndTime || '18:00',
        });
        const mods =
          st.enabledModules ||
          ws.enabledModules ||
          DEFAULT_ACTIVE_WORKSPACE_MODULES;
        setEnabledModules(Array.isArray(mods) ? mods : [...DEFAULT_ACTIVE_WORKSPACE_MODULES]);
      })
      .catch(() => null);

    workspacesApi
      .getSubscription(activeWorkspaceId)
      .then((sub) => setSubscriptionData(sub))
      .catch(() => setSubscriptionData(null));
  }, [activeWorkspaceId]);

  const canManageWorkspace =
    Boolean(activeWorkspace?.isOwner) ||
    hasPermission('settings.update') ||
    hasPermission('workspace.update');
  // Owners and admins, or anyone allowed to see billing; the server checks again
  const canSeeAiBilling =
    Boolean(activeWorkspace?.isOwner) || hasPermission('ai.manage') || hasPermission('billing.view');
  const canManageNotifications = canManageWorkspace || hasPermission('notifications.manage');
  const isPersonalWorkspace = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';
  const canSeeOrgBilling = !isPersonalWorkspace && hasPermission('billing.view');
  const canSeePersonalBilling = isPersonalWorkspace && (Boolean(activeWorkspace?.isOwner) || hasPermission('personal.billing.manage'));
  const canSeeIntegrations =
    !isPersonalWorkspace && isModuleEnabled('integrations') && hasPermission('integrations.manage');

  return (
    <PremiumPage flush width={activeTab === 'notifications' ? 'max-w-6xl' : 'max-w-4xl'} className="mx-0">
      <PageHero
        icon={Settings}
        crumbs={[{ label: 'Administration' }, { label: 'Workspace settings' }]}
        title="Account & workspace settings"
        description="Manage your personal profile, appearance preferences, security, and workspace."
      />

      {/* Settings Navigation Tabs */}
      <SegmentedTabs
        label="Settings sections"
        value={activeTab}
        onChange={(id) => setActiveTab(id)}
        items={[
          { id: 'profile', label: 'My Profile', icon: User },
          { id: 'notifications', label: 'Notifications & Quiet Hours', icon: Bell },
          { id: 'appearance', label: 'Appearance', icon: Sun },
          { id: 'security', label: 'Sign-in & Security', icon: Shield },
          ...(canManageWorkspace
            ? [
              { id: 'workspace', label: 'Workspace & Branding', icon: Building },
              { id: 'modules', label: 'Modules & Features', icon: Layers },
            ]
            : []),
          ...(canSeeAiBilling ? [{ id: 'ai', label: 'AI usage & billing', icon: Wand2 }] : []),
          ...(canSeeIntegrations ? [{ id: 'integrations', label: 'Integrations', icon: Plug }] : []),
          ...(canSeeOrgBilling || canSeePersonalBilling
            ? [{ id: 'billing', label: isPersonalWorkspace ? 'Plan & Usage' : 'Billing & Plan', icon: CreditCard }]
            : []),
        ] as Array<{ id: SettingsTabId; label: string; icon: typeof Settings }>}
      />

      {/* Tab: Profile */}
      {activeTab === 'profile' && (
        <div className="space-y-4">
          <AccountSettingsLink />
          {activeWorkspaceId && isWorkspaceAdmin && (
            <Link
              href="/settings/data-retention"
              className={cn(premiumCard, 'group flex items-center justify-between gap-3 p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong')}
            >
              <span>
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-info/10 text-info-ink ring-1 ring-inset ring-info/15"><Database className="h-3.5 w-3.5" strokeWidth={1.75} /></span> Data &amp; retention
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">What is kept for 12 months, exports, legal hold</span>
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          )}
          {activeWorkspaceId && hasPermission('task.create') && (
            <Link
              href="/settings/tasks?tab=due-time"
              className={cn(premiumCard, 'group flex items-center justify-between gap-3 p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-border-strong')}
            >
              <span>
                <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary-ink ring-1 ring-inset ring-primary/15"><Clock className="h-3.5 w-3.5" strokeWidth={1.75} /></span> Default due time
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">When your new tasks are due if you pick only a date</span>
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </Link>
          )}
        </div>
      )}

      {/* Tab: Notifications */}
      {activeTab === 'notifications' && (
        <div className="space-y-4">
          {canManageNotifications && activeWorkspaceId ? (
            <>
              <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                <div className="inline-flex min-w-max gap-1 rounded-xl border border-border/60 bg-muted/70 p-1" role="group" aria-label="Notification settings scope">
                  <button
                    onClick={() => setNotifSubView('workspace')}
                    aria-pressed={notifSubView === 'workspace'}
                    className={cn('h-8 rounded-lg px-3 text-[13px] font-medium transition-all', notifSubView === 'workspace' ? 'bg-surface text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-border/70' : 'text-muted-foreground hover:text-foreground')}
                  >
                    Workspace Notifications Policy
                  </button>
                  <button
                    onClick={() => setNotifSubView('personal')}
                    aria-pressed={notifSubView === 'personal'}
                    className={cn('h-8 rounded-lg px-3 text-[13px] font-medium transition-all', notifSubView === 'personal' ? 'bg-surface text-foreground shadow-[0_1px_3px_rgba(15,23,42,0.08)] ring-1 ring-border/70' : 'text-muted-foreground hover:text-foreground')}
                  >
                    My Personal Preferences & Quiet Hours
                  </button>
                </div>
              </div>
              {notifSubView === 'workspace' ? (
                <WorkspaceNotificationSettings workspaceId={activeWorkspaceId} />
              ) : (
                <NotificationPreferencesTab workspaceId={activeWorkspaceId} />
              )}
            </>
          ) : (
            <NotificationPreferencesTab workspaceId={activeWorkspaceId || undefined} />
          )}
        </div>
      )}

      {/* Tab: Appearance */}
      {activeTab === 'appearance' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px] font-semibold">Appearance & Themes</CardTitle>
            <CardDescription>
              Customize how {siteName} looks on your device. Themes adapt immediately without reloading.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4 max-w-md">
              <button
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={cn('cursor-pointer rounded-2xl border p-4 text-center transition-all duration-200 hover:-translate-y-0.5', theme === 'light' ? 'border-primary/40 bg-primary/[0.05] ring-2 ring-primary/20 shadow-sm' : 'border-border/80 bg-surface hover:border-border-strong')}
              >
                <Sun className="w-6 h-6 mx-auto mb-2 text-warning" />
                <span className="block text-xs font-bold text-foreground">Light</span>
                <span className="text-[10px] text-muted-foreground">Crisp & clear</span>
              </button>

              <button
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={cn('cursor-pointer rounded-2xl border p-4 text-center transition-all duration-200 hover:-translate-y-0.5', theme === 'dark' ? 'border-primary/40 bg-primary/[0.05] ring-2 ring-primary/20 shadow-sm' : 'border-border/80 bg-surface hover:border-border-strong')}
              >
                <Moon className="w-6 h-6 mx-auto mb-2 text-primary" />
                <span className="block text-xs font-bold text-foreground">Dark</span>
                <span className="text-[10px] text-muted-foreground">Calm & focused</span>
              </button>

              <button
                onClick={() => setTheme('system')}
                aria-pressed={theme === 'system'}
                className={cn('cursor-pointer rounded-2xl border p-4 text-center transition-all duration-200 hover:-translate-y-0.5', theme === 'system' ? 'border-primary/40 bg-primary/[0.05] ring-2 ring-primary/20 shadow-sm' : 'border-border/80 bg-surface hover:border-border-strong')}
              >
                <Monitor className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
                <span className="block text-xs font-bold text-foreground">System</span>
                <span className="text-[10px] text-muted-foreground">Follows OS</span>
              </button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tab: Security */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          <PersonalAccountSecurityPanel />
          {activeWorkspaceId && !isPersonalWorkspace && hasPermission('settings.security') && (
            <WorkspaceSignInPolicy workspaceId={activeWorkspaceId} workspaceName={activeWorkspace?.name || ''} />
          )}
        </div>
      )}

      {/* Tab: Workspace */}
      {activeTab === 'workspace' && canManageWorkspace && (
        <div className="space-y-4">
          {wsStatusMsg && (
            <div
              className={`rounded-xl border p-3 text-xs font-medium ${wsStatusMsg.type === 'success'
                ? 'border-success/20 bg-success/[0.06] text-success-ink'
                : 'border-destructive/20 bg-destructive/[0.06] text-destructive-ink'
                }`}
            >
              {wsStatusMsg.text}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px] font-semibold">Workspace Profile, Branding & Schedule</CardTitle>
              <CardDescription>
                Customize workspace identity, accent color, regional formatting, and working hours for {activeWorkspace?.name || 'this workspace'}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Workspace Name"
                  value={wsForm.name}
                  onChange={(e) => setWsForm({ ...wsForm, name: e.target.value })}
                  disabled={!canManageWorkspace}
                />
                <Input
                  label="Workspace Slug"
                  value={activeWorkspace?.slug || '-'}
                  disabled
                />
                {!isPersonalWorkspace && (
                  <>
                    <Input
                      label="Company / Organization Name"
                      value={wsForm.companyName}
                      onChange={(e) => setWsForm({ ...wsForm, companyName: e.target.value })}
                      disabled={!canManageWorkspace}
                    />
                    <Input
                      label="Industry"
                      value={wsForm.industry}
                      onChange={(e) => setWsForm({ ...wsForm, industry: e.target.value })}
                      disabled={!canManageWorkspace}
                    />
                    <Input
                      label="Contact Email"
                      value={wsForm.contactEmail}
                      onChange={(e) => setWsForm({ ...wsForm, contactEmail: e.target.value })}
                      disabled={!canManageWorkspace}
                    />
                    <Input
                      label="Contact Phone"
                      value={wsForm.contactPhone}
                      onChange={(e) => setWsForm({ ...wsForm, contactPhone: e.target.value })}
                      disabled={!canManageWorkspace}
                    />
                  </>
                )}
                <Input
                  label="Country"
                  value={wsForm.country}
                  onChange={(e) => setWsForm({ ...wsForm, country: e.target.value })}
                  disabled={!canManageWorkspace}
                />
                <Input
                  label="Timezone"
                  value={wsForm.timezone}
                  onChange={(e) => setWsForm({ ...wsForm, timezone: e.target.value })}
                  disabled={!canManageWorkspace}
                />
                <Input
                  label="Currency"
                  value={wsForm.currency}
                  onChange={(e) => setWsForm({ ...wsForm, currency: e.target.value })}
                  disabled={!canManageWorkspace}
                />
                <div className="space-y-1.5">
                  <Input
                    label="Logo URL"
                    value={wsForm.logoUrl}
                    onChange={(e) => setWsForm({ ...wsForm, logoUrl: e.target.value })}
                    disabled={!canManageWorkspace}
                    placeholder="https://..."
                  />
                  {canManageWorkspace && activeWorkspaceId && (
                    <div className="flex items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-hover">
                        Upload Logo File
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file || !activeWorkspaceId) return;
                            try {
                              const uploaded = await workspacesApi.uploadBrandingLogo(activeWorkspaceId, file);
                              setWsForm((prev) => ({ ...prev, logoUrl: uploaded.logoUrl }));
                              await refreshContext();
                              setWsStatusMsg({ type: 'success', text: 'Workspace logo uploaded cleanly to active storage provider.' });
                            } catch (err: any) {
                              setWsStatusMsg({ type: 'error', text: err?.message || 'Logo upload failed.' });
                            }
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">Brand Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={wsForm.brandColor}
                      onChange={(e) => setWsForm({ ...wsForm, brandColor: e.target.value })}
                      disabled={!canManageWorkspace}
                      className="h-9 w-12 rounded-lg border border-border bg-background p-1"
                    />
                    <Input
                      value={wsForm.brandColor}
                      onChange={(e) => setWsForm({ ...wsForm, brandColor: e.target.value })}
                      disabled={!canManageWorkspace}
                      className="h-9"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label="Work Start"
                    type="time"
                    value={wsForm.workStartTime}
                    onChange={(e) => setWsForm({ ...wsForm, workStartTime: e.target.value })}
                    disabled={!canManageWorkspace}
                  />
                  <Input
                    label="Work End"
                    type="time"
                    value={wsForm.workEndTime}
                    onChange={(e) => setWsForm({ ...wsForm, workEndTime: e.target.value })}
                    disabled={!canManageWorkspace}
                  />
                </div>
              </div>

              {!isPersonalWorkspace && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-foreground">Working Days</label>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { id: 1, label: 'MON' },
                      { id: 2, label: 'TUE' },
                      { id: 3, label: 'WED' },
                      { id: 4, label: 'THU' },
                      { id: 5, label: 'FRI' },
                      { id: 6, label: 'SAT' },
                      { id: 0, label: 'SUN' },
                    ].map((day) => {
                      const active = wsForm.workingDays.includes(day.id);
                      return (
                        <button
                          key={day.id}
                          type="button"
                          disabled={!canManageWorkspace}
                          onClick={() =>
                            setWsForm((prev) => ({
                              ...prev,
                              workingDays: active
                                ? prev.workingDays.filter((d) => d !== day.id)
                                : [...prev.workingDays, day.id],
                            }))
                          }
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${active
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-surface text-muted-foreground'
                            }`}
                        >
                          {day.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {canManageWorkspace && activeWorkspaceId && (
                <div className="pt-2">
                  <Button
                    loading={wsSaving}
                    onClick={async () => {
                      try {
                        setWsSaving(true);
                        setWsStatusMsg(null);
                        await workspacesApi.updateWorkspace(activeWorkspaceId, {
                          name: wsForm.name.trim(),
                          description: wsForm.description.trim() || undefined,
                          businessName: wsForm.companyName.trim() || undefined,
                          industryType: wsForm.industry.trim() || undefined,
                          country: wsForm.country.trim() || undefined,
                          brandColor: wsForm.brandColor,
                          logoUrl: wsForm.logoUrl.trim() || undefined,
                          contactEmail: wsForm.contactEmail.trim() || undefined,
                          contactPhone: wsForm.contactPhone.trim() || undefined,
                          timezone: wsForm.timezone,
                          currency: wsForm.currency,
                          timeFormat: wsForm.timeFormat,
                        } as any);
                        await workspacesApi.updateSettings(activeWorkspaceId, {
                          workingDays: wsForm.workingDays,
                          workStartTime: wsForm.workStartTime,
                          workEndTime: wsForm.workEndTime,
                        });
                        await refreshContext();
                        setWsStatusMsg({ type: 'success', text: 'Workspace branding & settings saved.' });
                      } catch (e: any) {
                        setWsStatusMsg({ type: 'error', text: e?.message || 'Unable to save workspace settings.' });
                      } finally {
                        setWsSaving(false);
                      }
                    }}
                  >
                    Save Workspace Changes
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px] font-semibold flex items-center gap-2">
                <Sliders className="w-4 h-4 text-primary" />
                <span>Tasks Settings Engine</span>
              </CardTitle>
              <CardDescription>
                Configure task fields, workload rules, approvals, reminders, checklists, time tracking, saved filters and default due times.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {[
                  { tab: 'reminders', label: 'Reminders' },
                  { tab: 'approval', label: 'Approval' },
                  { tab: 'checklists', label: 'Checklists' },
                  { tab: 'filters', label: 'Filters' },
                  { tab: 'workload', label: 'Workload' },
                  { tab: 'time-tracking', label: 'Time Tracking' },
                  { tab: 'fields', label: 'Fields' },
                  { tab: 'due-time', label: 'Default due time' },
                ].map((t) => (
                  <Link
                    key={t.tab}
                    href={`/settings/tasks?tab=${t.tab}`}
                    className="px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-xs font-medium text-foreground transition-colors"
                  >
                    {t.label}
                  </Link>
                ))}
                <Link
                  href="/settings/locations"
                  className="px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-xs font-medium text-foreground transition-colors"
                >
                  Locations
                </Link>
              </div>
              <Link
                href="/settings/tasks"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
              >
                <span>Open Centralized Tasks Settings</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </CardContent>
          </Card>

          {activeWorkspaceId && !isPersonalWorkspace && (
            <MyWorkplaceAdminConfigCard workspaceId={activeWorkspaceId} />
          )}
        </div>
      )}

      {activeTab === 'modules' && canManageWorkspace && (
        <div className="space-y-4">
          {wsStatusMsg && (
            <div
              className={`rounded-xl border p-3 text-xs font-medium ${wsStatusMsg.type === 'success'
                ? 'border-success/20 bg-success/[0.06] text-success-ink'
                : 'border-destructive/20 bg-destructive/[0.06] text-destructive-ink'
                }`}
            >
              {wsStatusMsg.text}
            </div>
          )}

          {moduleImpactWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2 text-xs">
              <div className="font-bold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" />
                Dependency Impact Detected
              </div>
              <ul className="list-disc pl-5 space-y-1 text-foreground">
                {moduleImpactWarnings.map((w) => (
                  <li key={w.moduleKey}>{w.message}</li>
                ))}
              </ul>
              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!activeWorkspaceId) return;
                    setWsSaving(true);
                    try {
                      await workspacesApi.updateSettings(activeWorkspaceId, {
                        enabledModules,
                        acknowledgeDependencyWarnings: true,
                      });
                      setModuleImpactWarnings([]);
                      await refreshContext();
                      setWsStatusMsg({ type: 'success', text: 'Enabled modules updated across workspace navigation.' });
                    } finally {
                      setWsSaving(false);
                    }
                  }}
                >
                  Confirm & Save Modules
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setModuleImpactWarnings([])}>
                  Review Again
                </Button>
              </div>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-[15px] font-semibold">Workspace Modules & Features</CardTitle>
              <CardDescription>
                Control which sidebar sections and workspace capabilities are visible in {activeWorkspace?.name || 'this workspace'}.
              </CardDescription>
            </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-xl border border-border bg-muted/30 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-foreground">Records & Inventory Setup</div>
                    <div className="text-[11px] text-muted-foreground">
                      Configure optional Records Database, Inventory Master Data, presets, terminology, and the 8-step setup wizard.
                    </div>
                  </div>
                  <Link
                    href="/settings/resources"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground transition-colors"
                  >
                    <span>Open Setup Center</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {WORKSPACE_MODULE_CATALOG.filter((m) => !isPersonalWorkspace || !m.organizationalOnly).map((mod) => {
                  const active = enabledModules.includes(mod.key);
                  const locked = mod.key === 'tasks';
                  return (
                    <label
                      key={mod.key}
                      className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${active ? 'border-primary/40 bg-primary/5' : 'border-border bg-background opacity-75'
                        } ${locked || !canManageWorkspace ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                    >
                      <div>
                        <div className="text-xs font-bold text-foreground">
                          {mod.label}
                          {locked && <span className="ml-1 text-[10px] font-normal text-muted-foreground">(Core)</span>}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">{mod.description}</div>
                      </div>
                      <input
                        type="checkbox"
                        disabled={locked || !canManageWorkspace}
                        checked={active}
                        onChange={(e) => {
                          setModuleImpactWarnings([]);
                          setEnabledModules((prev) =>
                            e.target.checked
                              ? Array.from(new Set([...prev, mod.key]))
                              : prev.filter((item) => item !== mod.key),
                          );
                        }}
                      />
                    </label>
                  );
                })}
              </div>

              {canManageWorkspace && activeWorkspaceId && (
                <Button
                  loading={wsSaving}
                  onClick={async () => {
                    try {
                      setWsSaving(true);
                      setWsStatusMsg(null);
                      const impact = await workspacesApi.checkModuleDisableImpact(
                        activeWorkspaceId,
                        enabledModules,
                      );
                      if (impact?.requiresConfirmation && impact.warnings?.length > 0) {
                        setModuleImpactWarnings(impact.warnings);
                        return;
                      }
                      await workspacesApi.updateSettings(activeWorkspaceId, {
                        enabledModules,
                      });
                      await refreshContext();
                      setWsStatusMsg({ type: 'success', text: 'Enabled workspace modules saved.' });
                    } catch (e: any) {
                      setWsStatusMsg({ type: 'error', text: e?.message || 'Unable to update modules.' });
                    } finally {
                      setWsSaving(false);
                    }
                  }}
                >
                  Save Module Configuration
                </Button>
              )}
            </CardContent>
          </Card>

          {activeWorkspaceId && !isPersonalWorkspace && (
            <MyWorkplaceAdminConfigCard workspaceId={activeWorkspaceId} />
          )}
        </div>
      )}

      {activeTab === 'ai' && canSeeAiBilling && activeWorkspaceId && <MovedToBilling tab="ai" />}

      {activeTab === 'integrations' && canManageWorkspace && !isPersonalWorkspace && (
        <Card>
          <CardHeader>
            <CardTitle className="text-[15px] font-semibold">Your own messaging</CardTitle>
            <CardDescription>
              Send {activeWorkspace?.name || 'this workspace'}&apos;s notifications and invitations through your own WhatsApp API
              or SMTP server. Without them, the platform&apos;s default channels are used.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 max-w-2xl">
            {[
              { name: 'WhatsApp Business API', text: 'Your own number, access token and message templates.' },
              { name: 'SMTP email', text: 'Your own mail server and sender address.' },
            ].map((c) => (
              <div key={c.name} className="flex items-center justify-between gap-4 rounded-xl border border-border p-4">
                <div>
                  <p className="text-sm font-semibold text-foreground">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.text}</p>
                </div>
                <Link href="/integrations" className="shrink-0">
                  <Button variant="outline" size="sm">Set up</Button>
                </Link>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              The platform WhatsApp channel, outbound email, Google Calendar and webhooks are managed by the platform administrator.
            </p>
          </CardContent>
        </Card>
      )}

      {activeTab === 'billing' && canSeePersonalBilling && (
        <Card>
          <CardContent className="p-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-foreground">Personal Plan &amp; Usage</h3>
              <p className="text-xs text-muted-foreground mt-1">
                Review your free Personal plan limits, AI credit balance, owned business workspace slots, and personal communication preferences.
              </p>
            </div>
            <Link href="/billing" className="shrink-0">
              <Button>Open Plan &amp; Usage</Button>
            </Link>
          </CardContent>
        </Card>
      )}

      {activeTab === 'billing' && canSeeOrgBilling && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Current plan"
              value={subscriptionData?.subscription?.planCode || 'FREE'}
              icon={CreditCard}
              tone="primary"
              badge={
                <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success-ink ring-1 ring-inset ring-success/20">
                  {subscriptionData?.subscription?.status || 'ACTIVE'}
                </span>
              }
            />
            <StatCard
              label="Seat capacity"
              value={`${subscriptionData?.usage?.activeMembers ?? 1} / ${subscriptionData?.usage?.memberLimit ?? 10}`}
              icon={UsersIcon}
              tone="info"
              hint={
                <span className="block space-y-1.5">
                  <ProgressTrack value={(subscriptionData?.usage?.activeMembers ?? 1) / Math.max(1, subscriptionData?.usage?.memberLimit ?? 10)} tone="info" label="Seats used" className="w-28" />
                  <span className="block">
                    {subscriptionData?.usage?.availableSeats ??
                      Math.max(0, (subscriptionData?.usage?.memberLimit ?? 10) - (subscriptionData?.usage?.activeMembers ?? 1))}{' '}
                    seat(s) available
                  </span>
                </span>
              }
            />
            <StatCard
              label="Storage quota"
              value={`${subscriptionData?.usage?.storageUsedMb ?? 0} MB`}
              icon={HardDrive}
              tone="success"
              hint={`of ${subscriptionData?.usage?.storageLimitMb ?? 1024} MB limit`}
            />
            <StatCard
              label="Workspace wallet"
              value={
                <>
                  {((subscriptionData?.wallet?.balanceCents ?? 0) / 100).toFixed(2)} <span className="text-base font-semibold text-muted-foreground">{subscriptionData?.wallet?.currency || wsForm.currency}</span>
                </>
              }
              icon={Wallet}
              tone="warning"
              hint="Money balance"
            />
          </div>
          <Link href="/billing">
            <Button className={gradientCta}>
              <CreditCard className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              Open billing &amp; subscription
            </Button>
          </Link>
        </div>
      )}
    </PremiumPage>
  );
}

/** AI usage and billing moved into the Billing section; old links land here and are sent on. */
function MovedToBilling({ tab }: { tab: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(`/billing?tab=${tab}`);
  }, [router, tab]);
  return (
    <p className="text-sm text-muted-foreground">
      AI usage and credits are now in <Link href={`/billing?tab=${tab}`} className="text-primary hover:underline">Billing</Link>.
    </p>
  );
}
