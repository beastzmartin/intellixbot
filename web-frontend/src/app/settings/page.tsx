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
} from 'lucide-react';
import Link from 'next/link';
import { notificationsApi, QuietHours } from '@/lib/api/notifications.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { WORKSPACE_MODULE_CATALOG } from '@/lib/workspace/module-visibility';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useTheme } from '@/components/theme/ThemeProvider';
import { AccountSettingsLink, WorkspaceSignInPolicy } from '@/components/settings/WorkspaceSignInPolicy';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/Card';

type SettingsTabId =
  | 'profile'
  | 'appearance'
  | 'security'
  | 'workspace'
  | 'modules'
  | 'integrations'
  | 'billing'
  | 'notifications';

export default function SettingsPage() {
  const { activeWorkspace, activeWorkspaceId, hasPermission, refreshContext } = useWorkspace();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTabId>('profile');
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
  const [integrations, setIntegrations] = useState({
    whatsappEnabled: true,
    whatsappPhoneId: '',
    emailEnabled: false,
    smtpFrom: '',
    googleCalendarSync: false,
    webhookUrl: '',
    webhookSecret: '',
  });
  const [subscriptionData, setSubscriptionData] = useState<any>(null);
  const [wsSaving, setWsSaving] = useState(false);
  const [wsStatusMsg, setWsStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const paramTab = new URLSearchParams(window.location.search).get('tab');
      if (
        paramTab &&
        ['profile', 'notifications', 'appearance', 'security', 'workspace', 'modules', 'integrations', 'billing'].includes(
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
          WORKSPACE_MODULE_CATALOG.map((m) => m.key);
        setEnabledModules(Array.isArray(mods) ? mods : WORKSPACE_MODULE_CATALOG.map((m) => m.key));
        if (st.integrationConfigs && typeof st.integrationConfigs === 'object') {
          setIntegrations((prev) => ({ ...prev, ...st.integrationConfigs }));
        }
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

  const isPersonalWorkspace = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
          <Settings className="w-6 h-6 text-primary" />
          <span>Account & Workspace Settings</span>
        </h1>
        <p className="text-xs text-muted-foreground mt-1">
          Manage your personal profile, appearance preferences, security, and workspace.
        </p>
      </div>

      {/* Settings Navigation Tabs */}
      <div className="border-b border-border flex space-x-6 overflow-x-auto">
        {[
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
          ...(canManageWorkspace && !isPersonalWorkspace
            ? [
                { id: 'integrations', label: 'Integrations', icon: Plug },
                { id: 'billing', label: 'Billing & Plan', icon: CreditCard },
              ]
            : []),
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`py-3 text-xs font-semibold border-b-2 flex items-center space-x-2 transition-colors cursor-pointer shrink-0 ${activeTab === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab: Profile */}
      {activeTab === 'profile' && <AccountSettingsLink />}

      {/* Tab: Notifications */}
      {activeTab === 'notifications' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Notification Categories</CardTitle>
              <CardDescription>
                Choose which collaborative events and team updates trigger in-app notifications.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { key: 'TASK_ASSIGNED', title: 'Task Assignments', desc: 'When you are added or assigned to a task' },
                { key: 'MENTION', title: 'Mentions (@you)', desc: 'When another collaborator mentions you in comments or descriptions' },
                { key: 'COMMENT', title: 'Task Comments', desc: 'When new comments are posted on tasks you created or participate in' },
                { key: 'STATUS_CHANGE', title: 'Status & State Changes', desc: 'When task statuses change or dependencies update' },
                { key: 'DEPARTMENT_UPDATE', title: 'Department Updates', desc: 'When you are added or leadership changes in your department' },
                { key: 'REMINDER', title: 'Due Date Reminders', desc: 'When upcoming task deadlines approach' },
              ].map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between p-3.5 rounded-xl border border-border bg-surface hover:bg-surface-hover transition-colors"
                >
                  <div>
                    <p className="text-xs font-bold text-foreground">{item.title}</p>
                    <p className="text-[11px] text-muted-foreground">{item.desc}</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={(catPreferences as any)[item.key]}
                      onChange={(e) => {
                        const next = { ...catPreferences, [item.key]: e.target.checked };
                        setCatPreferences(next);
                        notificationsApi.updatePreferences([
                          { category: item.key, channel: 'IN_APP', enabled: e.target.checked },
                        ]).catch(() => { });
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-primary"></div>
                  </label>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center space-x-2">
                <Clock className="w-4 h-4 text-primary" />
                <span>Quiet Hours & Do Not Disturb</span>
              </CardTitle>
              <CardDescription>
                Mute push notifications and non-critical sound alerts during your focus or sleeping hours.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-3.5 rounded-xl border border-border bg-muted/20">
                <div>
                  <p className="text-xs font-bold text-foreground">Enable Scheduled Quiet Hours</p>
                  <p className="text-[11px] text-muted-foreground">Automatically suppress sound and push alerts during set times</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quietHours.enabled}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setQuietHours((prev) => ({ ...prev, enabled }));
                      notificationsApi.updateQuietHours({ enabled }).catch(() => { });
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-muted peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-primary"></div>
                </label>
              </div>

              {quietHours.enabled && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl border border-border bg-surface">
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1.5">Start Time</label>
                    <input
                      type="time"
                      value={quietHours.startTime}
                      onChange={(e) => {
                        const startTime = e.target.value;
                        setQuietHours((prev) => ({ ...prev, startTime }));
                        notificationsApi.updateQuietHours({ startTime }).catch(() => { });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-border bg-surface text-foreground text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-foreground mb-1.5">End Time</label>
                    <input
                      type="time"
                      value={quietHours.endTime}
                      onChange={(e) => {
                        const endTime = e.target.value;
                        setQuietHours((prev) => ({ ...prev, endTime }));
                        notificationsApi.updateQuietHours({ endTime }).catch(() => { });
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-border bg-surface text-foreground text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="pt-2 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-foreground">Do Not Disturb (DND)</p>
                  <p className="text-[11px] text-muted-foreground">
                    {quietHours.dndUntil && new Date(quietHours.dndUntil) > new Date()
                      ? `Active until ${new Date(quietHours.dndUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : 'Temporarily mute all incoming notifications'}
                  </p>
                </div>
                {quietHours.dndUntil && new Date(quietHours.dndUntil) > new Date() ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setQuietHours((prev) => ({ ...prev, dndUntil: null }));
                      notificationsApi.updateQuietHours({ dndUntil: null }).catch(() => { });
                    }}
                    className="text-xs"
                  >
                    Turn Off DND
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const dndUntil = new Date(Date.now() + 60 * 60 * 1000).toISOString();
                      setQuietHours((prev) => ({ ...prev, dndUntil }));
                      notificationsApi.updateQuietHours({ dndUntil }).catch(() => { });
                    }}
                    className="text-xs"
                  >
                    Mute for 1 Hour
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab: Appearance */}
      {activeTab === 'appearance' && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Appearance & Themes</CardTitle>
            <CardDescription>
              Customize how TaskFlow looks on your device. Themes adapt immediately without reloading.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4 max-w-md">
              <button
                onClick={() => setTheme('light')}
                className={`p-4 rounded-2xl border text-center transition-all cursor-pointer ${theme === 'light'
                  ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                  : 'border-border bg-surface hover:bg-surface-hover'
                  }`}
              >
                <Sun className="w-6 h-6 mx-auto mb-2 text-warning" />
                <span className="block text-xs font-bold text-foreground">Light</span>
                <span className="text-[10px] text-muted-foreground">Crisp & clear</span>
              </button>

              <button
                onClick={() => setTheme('dark')}
                className={`p-4 rounded-2xl border text-center transition-all cursor-pointer ${theme === 'dark'
                  ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                  : 'border-border bg-surface hover:bg-surface-hover'
                  }`}
              >
                <Moon className="w-6 h-6 mx-auto mb-2 text-primary" />
                <span className="block text-xs font-bold text-foreground">Dark</span>
                <span className="text-[10px] text-muted-foreground">Calm & focused</span>
              </button>

              <button
                onClick={() => setTheme('system')}
                className={`p-4 rounded-2xl border text-center transition-all cursor-pointer ${theme === 'system'
                  ? 'border-primary ring-2 ring-primary/20 bg-primary/5'
                  : 'border-border bg-surface hover:bg-surface-hover'
                  }`}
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
        <div className="space-y-4">
          <AccountSettingsLink />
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
              className={`rounded-xl border p-3 text-xs font-medium ${
                wsStatusMsg.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-600'
              }`}
            >
              {wsStatusMsg.text}
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Workspace Profile, Branding & Schedule</CardTitle>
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
                          className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            active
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
              <CardTitle className="text-base flex items-center gap-2">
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
                  { tab: 'filters', label: 'Filters & Defaults' },
                  { tab: 'workload', label: 'Workload' },
                  { tab: 'time-tracking', label: 'Time Tracking' },
                  { tab: 'fields', label: 'Fields' },
                ].map((t) => (
                  <Link
                    key={t.tab}
                    href={`/settings/tasks?tab=${t.tab}`}
                    className="px-3 py-1.5 rounded-xl border border-border bg-surface hover:bg-surface-hover text-xs font-medium text-foreground transition-colors"
                  >
                    {t.label}
                  </Link>
                ))}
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
        </div>
      )}

      {activeTab === 'modules' && canManageWorkspace && (
        <div className="space-y-4">
          {wsStatusMsg && (
            <div
              className={`rounded-xl border p-3 text-xs font-medium ${
                wsStatusMsg.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-600'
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
              <CardTitle className="text-base">Workspace Modules & Features</CardTitle>
              <CardDescription>
                Control which sidebar sections and workspace capabilities are visible in {activeWorkspace?.name || 'this workspace'}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {WORKSPACE_MODULE_CATALOG.filter((m) => !isPersonalWorkspace || !m.organizationalOnly).map((mod) => {
                  const active = enabledModules.includes(mod.key);
                  const locked = mod.key === 'tasks';
                  return (
                    <label
                      key={mod.key}
                      className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${
                        active ? 'border-primary/40 bg-primary/5' : 'border-border bg-background opacity-75'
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
        </div>
      )}

      {activeTab === 'integrations' && canManageWorkspace && !isPersonalWorkspace && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Workspace Integrations (Isolated Per Workspace)</CardTitle>
            <CardDescription>
              Configure messaging channels and outbound webhooks scoped strictly to {activeWorkspace?.name || 'this workspace'}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 max-w-2xl">
            {wsStatusMsg && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {wsStatusMsg.text}
              </div>
            )}

            <div className="space-y-3 rounded-xl border border-border p-4">
              <label className="flex items-center justify-between text-xs font-semibold cursor-pointer">
                <span>WhatsApp (IntellixAPI) Workspace Notifications & Invites</span>
                <input
                  type="checkbox"
                  disabled={!canManageWorkspace}
                  checked={Boolean(integrations.whatsappEnabled)}
                  onChange={(e) => setIntegrations({ ...integrations, whatsappEnabled: e.target.checked })}
                />
              </label>
              <Input
                label="WhatsApp Sender ID / Channel Tag (Optional)"
                value={integrations.whatsappPhoneId}
                onChange={(e) => setIntegrations({ ...integrations, whatsappPhoneId: e.target.value })}
                disabled={!canManageWorkspace}
              />
            </div>

            <div className="space-y-3 rounded-xl border border-border p-4">
              <label className="flex items-center justify-between text-xs font-semibold cursor-pointer">
                <span>Outbound Email Invitations</span>
                <input
                  type="checkbox"
                  disabled={!canManageWorkspace}
                  checked={Boolean(integrations.emailEnabled)}
                  onChange={(e) => setIntegrations({ ...integrations, emailEnabled: e.target.checked })}
                />
              </label>
              <Input
                label="Reply-To / From Email"
                value={integrations.smtpFrom}
                onChange={(e) => setIntegrations({ ...integrations, smtpFrom: e.target.value })}
                disabled={!canManageWorkspace}
              />
            </div>

            <div className="space-y-3 rounded-xl border border-border p-4">
              <label className="flex items-center justify-between text-xs font-semibold cursor-pointer">
                <span>Google Calendar Integration</span>
                <input
                  type="checkbox"
                  disabled={!canManageWorkspace}
                  checked={Boolean(integrations.googleCalendarSync)}
                  onChange={(e) => setIntegrations({ ...integrations, googleCalendarSync: e.target.checked })}
                />
              </label>
              <Input
                label="Outbound Webhook URL"
                value={integrations.webhookUrl}
                onChange={(e) => setIntegrations({ ...integrations, webhookUrl: e.target.value })}
                disabled={!canManageWorkspace}
                placeholder="https://hooks.example.com/..."
              />
              <Input
                label="Webhook Signing Secret (Masked when saved)"
                type="password"
                value={integrations.webhookSecret}
                onChange={(e) => setIntegrations({ ...integrations, webhookSecret: e.target.value })}
                disabled={!canManageWorkspace}
              />
            </div>

            {canManageWorkspace && activeWorkspaceId && (
              <Button
                loading={wsSaving}
                onClick={async () => {
                  try {
                    setWsSaving(true);
                    await workspacesApi.updateSettings(activeWorkspaceId, {
                      integrationConfigs: integrations,
                    });
                    setWsStatusMsg({ type: 'success', text: 'Integrations configuration saved cleanly.' });
                  } finally {
                    setWsSaving(false);
                  }
                }}
              >
                Save Integration Settings
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {activeTab === 'billing' && canManageWorkspace && !isPersonalWorkspace && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="p-4 pb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Current Plan
                </span>
              </CardHeader>
              <CardContent className="p-4 pt-1">
                <div className="text-xl font-extrabold text-foreground">
                  {subscriptionData?.subscription?.planCode || 'FREE'}
                </div>
                <Badge variant="secondary" className="mt-1 text-[10px]">
                  {subscriptionData?.subscription?.status || 'ACTIVE'}
                </Badge>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Seat Capacity
                </span>
              </CardHeader>
              <CardContent className="p-4 pt-1">
                <div className="text-xl font-extrabold text-foreground">
                  {subscriptionData?.usage?.activeMembers ?? 1} / {subscriptionData?.usage?.memberLimit ?? 10}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {subscriptionData?.usage?.availableSeats ??
                    Math.max(
                      0,
                      (subscriptionData?.usage?.memberLimit ?? 10) -
                        (subscriptionData?.usage?.activeMembers ?? 1),
                    )}{' '}
                  seat(s) available
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Storage Quota
                </span>
              </CardHeader>
              <CardContent className="p-4 pt-1">
                <div className="text-xl font-extrabold text-foreground">
                  {subscriptionData?.usage?.storageUsedMb ?? 0} MB
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  of {subscriptionData?.usage?.storageLimitMb ?? 1024} MB limit
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Workspace Wallet
                </span>
                <Wallet className="h-4 w-4 text-primary" />
              </CardHeader>
              <CardContent className="p-4 pt-1">
                <div className="text-xl font-extrabold text-foreground">
                  {((subscriptionData?.wallet?.balanceCents ?? 0) / 100).toFixed(2)}{' '}
                  {subscriptionData?.wallet?.currency || wsForm.currency}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Money balance
                </p>
              </CardContent>
            </Card>
          </div>
          <Link href="/billing">
            <Button>Open Billing & Subscription</Button>
          </Link>
        </div>
      )}
    </div>
  );
}
