'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { workspaceNotificationsApi, AudienceSpec } from '@/lib/api/notifications.api';
import { NotificationAudienceBuilder } from './NotificationAudienceBuilder';
import { Bell, CheckCircle2, Lock, Play, Plus, RefreshCw, RotateCcw, Search, ShieldAlert, Trash2 } from 'lucide-react';

export type WsNotifTab =
  | 'general'
  | 'events'
  | 'channels'
  | 'recipients'
  | 'rules'
  | 'reminders'
  | 'escalations'
  | 'quiet-hours'
  | 'templates'
  | 'history'
  | 'usage';

const TABS: Array<{ id: WsNotifTab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'events', label: 'Notification Events' },
  { id: 'channels', label: 'Channels' },
  { id: 'recipients', label: 'Recipients' },
  { id: 'rules', label: 'Notification Rules' },
  { id: 'reminders', label: 'Reminders' },
  { id: 'escalations', label: 'Escalations' },
  { id: 'quiet-hours', label: 'Quiet Hours' },
  { id: 'templates', label: 'Templates' },
  { id: 'history', label: 'Delivery History' },
  { id: 'usage', label: 'Usage' },
];

export function WorkspaceNotificationSettings({
  workspaceId,
  tabs,
  initialTab,
}: {
  workspaceId: string;
  /** Show only these sections (the Notification Command Center embeds subsets of this page). */
  tabs?: WsNotifTab[];
  initialTab?: WsNotifTab;
}) {
  const visibleTabs = tabs?.length ? TABS.filter((t) => tabs.includes(t.id)) : TABS;
  const [tab, setTab] = useState<WsNotifTab>(initialTab && visibleTabs.some((t) => t.id === initialTab) ? initialTab : visibleTabs[0]?.id || 'general');
  const [policy, setPolicy] = useState<{ settings: any; channels: any[]; eventMatrix: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Events filters & dirty tracking
  const [evSearch, setEvSearch] = useState('');
  const [evModule, setEvModule] = useState('');
  const [draftEvents, setDraftEvents] = useState<Record<string, any>>({});
  const [effectivePreview, setEffectivePreview] = useState<any>(null);

  // Rules state
  const [rules, setRules] = useState<any[]>([]);
  const [recipientsCatalog, setRecipientsCatalog] = useState<any[]>([]);
  const [ruleForm, setRuleForm] = useState({
    name: '',
    eventKey: 'task.assigned',
    logicalOperator: 'AND' as 'AND' | 'OR',
    priorityOrder: 100,
    scopeType: 'WORKSPACE' as 'WORKSPACE' | 'DEPARTMENT' | 'PROJECT',
    condField: 'priority',
    condOperator: 'EQUALS',
    condValue: 'URGENT',
    recipientTypes: ['TASK_ASSIGNEE', 'WORKSPACE_ADMINS'] as string[],
    audience: {} as AudienceSpec,
    channels: ['IN_APP', 'EMAIL'] as string[],
    deliveryTiming: 'IMMEDIATE',
    delayMinutes: 0,
  });
  const [ruleTestResult, setRuleTestResult] = useState<any>(null);

  // Escalations state
  const [escalations, setEscalations] = useState<{ policies: any[]; activeStates: any[] }>({
    policies: [],
    activeStates: [],
  });
  const [escForm, setEscForm] = useState({
    name: '',
    eventKey: 'task.overdue',
    delayMinutes: '60',
    maxAttempts: '2',
    recipientTypes: ['REPORTING_MANAGER', 'WORKSPACE_OWNER'] as string[],
    channels: ['IN_APP', 'EMAIL'] as string[],
  });

  // Templates state
  const [templates, setTemplates] = useState<any[]>([]);
  const [tplForm, setTplForm] = useState({
    eventKey: 'task.assigned',
    channel: 'EMAIL',
    language: 'en',
    name: 'Workspace Task Assigned Email',
    subject: '[{{workspace_name}}] {{task_key}}: {{task_title}}',
    titleTemplate: 'Assigned to {{task_key}}',
    bodyTemplate: '{{actor_name}} assigned "{{task_title}}" to you.',
    htmlBody: '',
  });
  const [tplPreview, setTplPreview] = useState<any>(null);

  // History & Usage
  const [deliveries, setDeliveries] = useState<any[]>([]);
  const [usage, setUsage] = useState<any>(null);

  const flash = (type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadPolicy = useCallback(async () => {
    setLoading(true);
    try {
      const res = await workspaceNotificationsApi.getSettings(workspaceId);
      setPolicy(res);
      setDraftEvents({});
    } catch (e: any) {
      flash('err', e?.message || 'Failed loading workspace notification policy');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  useEffect(() => {
    if (tab === 'recipients' || tab === 'rules' || tab === 'escalations') {
      workspaceNotificationsApi.getRecipientsCatalog(workspaceId).then((r) => setRecipientsCatalog(r.recipientTypes || [])).catch(() => null);
    }
    if (tab === 'rules') {
      workspaceNotificationsApi.listRules(workspaceId).then(setRules).catch(() => null);
    }
    if (tab === 'escalations') {
      workspaceNotificationsApi.listEscalations(workspaceId).then(setEscalations).catch(() => null);
    }
    if (tab === 'templates') {
      workspaceNotificationsApi.listTemplates(workspaceId).then(setTemplates).catch(() => null);
    }
    if (tab === 'history') {
      workspaceNotificationsApi.listDeliveries(workspaceId).then((r) => setDeliveries(r.items || [])).catch(() => null);
    }
    if (tab === 'usage') {
      workspaceNotificationsApi.getUsage(workspaceId).then(setUsage).catch(() => null);
    }
  }, [tab, workspaceId]);

  const saveGeneral = async (patch: Record<string, any>) => {
    setSaving(true);
    try {
      const res = await workspaceNotificationsApi.updateSettings(workspaceId, patch);
      setPolicy(res);
      flash('ok', 'Workspace notification settings saved.');
    } catch (e: any) {
      flash('err', e?.message || 'Could not save settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !policy) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900">
        Loading centralized workspace notification configuration...
      </div>
    );
  }

  const settings = policy.settings;
  const channelsMap = new Map(policy.channels.map((c: any) => [c.channel, c]));
  const filteredEvents = (policy.eventMatrix || []).filter((ev: any) => {
    if (evModule && ev.module !== evModule) return false;
    if (evSearch.trim()) {
      const q = evSearch.trim().toLowerCase();
      return (
        ev.displayName.toLowerCase().includes(q) ||
        ev.eventKey.toLowerCase().includes(q) ||
        ev.description.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const patchDraftEvent = (eventKey: string, patch: Record<string, any>) => {
    const base = policy.eventMatrix.find((e: any) => e.eventKey === eventKey) || {};
    setDraftEvents((prev) => ({
      ...prev,
      [eventKey]: { ...base, ...(prev[eventKey] || {}), ...patch },
    }));
  };

  const commitEventMatrix = async () => {
    const updates = Object.values(draftEvents);
    if (updates.length === 0) return;
    setSaving(true);
    try {
      const res = await workspaceNotificationsApi.updateEventMatrix(workspaceId, updates);
      setPolicy(res);
      setDraftEvents({});
      flash('ok', `Saved changes to ${updates.length} notification event(s).`);
    } catch (e: any) {
      flash('err', e?.message || 'Failed saving event matrix');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Sub-tabs */}
      {visibleTabs.length > 1 && (
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1.5 dark:border-slate-800 dark:bg-slate-900">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              tab === t.id
                ? 'bg-white text-indigo-700 shadow-sm dark:bg-slate-800 dark:text-indigo-300'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      )}

      {/* 1. GENERAL */}
      {tab === 'general' && (
        <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b pb-3 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-semibold">Workspace Notification Defaults & Branding</h3>
              <p className="text-xs text-slate-500">Controls workspace-wide defaults, failover routing, and branded emails.</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={settings.isEnabled}
                onChange={(e) => void saveGeneral({ isEnabled: e.target.checked })}
              />
              Enable Workspace Notifications
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Default Channel Routing Mode</span>
              <select
                value={settings.defaultRoutingMode}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, defaultRoutingMode: e.target.value } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="ALL_SELECTED">All Selected Channels</option>
                <option value="PRIMARY_ONLY">Primary Channel Only</option>
                <option value="PRIMARY_WITH_FAILOVER">Primary with Automatic Failover</option>
              </select>
            </label>

            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Primary Channel</span>
              <select
                value={settings.primaryChannel}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, primaryChannel: e.target.value } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                {['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Failover Backup Channel</span>
              <select
                value={settings.fallbackChannel || ''}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, fallbackChannel: e.target.value || null } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">None</option>
                {['IN_APP', 'EMAIL', 'WHATSAPP'].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>

            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Email Sender Display Name</span>
              <input
                value={settings.brandingFromName || ''}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, brandingFromName: e.target.value } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </label>

            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Reply-To Address</span>
              <input
                value={settings.brandingReplyTo || ''}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, brandingReplyTo: e.target.value } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </label>

            <label className="text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Brand Accent Hex</span>
              <input
                value={settings.brandingAccentColor || '#4f46e5'}
                onChange={(e) => setPolicy({ ...policy, settings: { ...settings, brandingAccentColor: e.target.value } })}
                className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={settings.suppressSelfNotifications}
              onChange={(e) => setPolicy({ ...policy, settings: { ...settings, suppressSelfNotifications: e.target.checked } })}
            />
            Suppress routine self-notifications (do not alert actor for their own edits)
          </label>

          <button
            disabled={saving}
            onClick={() =>
              void saveGeneral({
                defaultRoutingMode: settings.defaultRoutingMode,
                primaryChannel: settings.primaryChannel,
                fallbackChannel: settings.fallbackChannel,
                brandingFromName: settings.brandingFromName,
                brandingReplyTo: settings.brandingReplyTo,
                brandingAccentColor: settings.brandingAccentColor,
                suppressSelfNotifications: settings.suppressSelfNotifications,
              })
            }
            className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            Save Workspace Defaults
          </button>
        </div>
      )}

      {/* 2. NOTIFICATION EVENTS MATRIX */}
      {tab === 'events' && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  value={evSearch}
                  onChange={(e) => setEvSearch(e.target.value)}
                  placeholder="Search events..."
                  className="rounded-lg border pl-8 pr-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />
              </div>
              <select
                value={evModule}
                onChange={(e) => setEvModule(e.target.value)}
                className="rounded-lg border px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">All Modules</option>
                <option value="TASKS">Tasks</option>
                <option value="APPROVALS">Approvals</option>
                <option value="PROJECTS">Projects</option>
                <option value="DEPARTMENTS_EMPLOYEES">Departments & Employees</option>
                <option value="IDEAS">Ideas</option>
                <option value="REPORTS">Reports</option>
                <option value="WORKSPACE_ACCOUNT">Workspace & Account</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  setPolicy(await workspaceNotificationsApi.enableAllEligible(workspaceId));
                  flash('ok', 'Enabled all platform-eligible notification events.');
                }}
                className="rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
              >
                Enable All Eligible
              </button>
              <button
                onClick={async () => {
                  setPolicy(await workspaceNotificationsApi.disableAllOptional(workspaceId));
                  flash('ok', 'Disabled all optional events (mandatory events kept active).');
                }}
                className="rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
              >
                Disable All Optional
              </button>
              <button
                onClick={async () => {
                  setPolicy(await workspaceNotificationsApi.resetEventsToDefaults(workspaceId));
                  flash('ok', 'Reset workspace events back to platform defaults.');
                }}
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset to Defaults
              </button>
              {Object.keys(draftEvents).length > 0 && (
                <button
                  disabled={saving}
                  onClick={() => void commitEventMatrix()}
                  className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Save Changes ({Object.keys(draftEvents).length})
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b text-[11px] uppercase text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2 pr-3">Event</th>
                  <th className="px-2 py-2 text-center">Active</th>
                  <th className="px-2 py-2 text-center">In-App</th>
                  <th className="px-2 py-2 text-center">Email</th>
                  <th className="px-2 py-2 text-center">WhatsApp</th>
                  <th className="px-2 py-2 text-center">Push</th>
                  <th className="px-2 py-2">Timing & Priority</th>
                  <th className="px-2 py-2">Class</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-slate-800">
                {filteredEvents.map((rawEv: any) => {
                  const ev = { ...rawEv, ...(draftEvents[rawEv.eventKey] || {}) };
                  const lockedMand = ev.isPlatformMandatory || !ev.platformEnabled;
                  const waBlocked = !channelsMap.get('WHATSAPP')?.workspaceAvailable;
                  const emailBlocked = !channelsMap.get('EMAIL')?.workspaceAvailable;
                  const pushBlocked =
                    !channelsMap.get('WEB_PUSH')?.workspaceAvailable &&
                    !channelsMap.get('MOBILE_PUSH')?.workspaceAvailable;

                  return (
                    <tr key={ev.eventKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900 dark:text-white flex items-center gap-1.5">
                          {ev.displayName}
                          {ev.isPlatformMandatory && (
                            <span title="Mandatory Platform Event">
                              <Lock className="h-3 w-3 text-amber-500" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{ev.eventKey} · {ev.module}</div>
                      </td>
                      <td className="px-2 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={lockedMand}
                          checked={Boolean(ev.enabled)}
                          onChange={(e) => patchDraftEvent(ev.eventKey, { enabled: e.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2 text-center">
                        <input
                          type="checkbox"
                          disabled={!channelsMap.get('IN_APP')?.workspaceAvailable}
                          checked={Boolean(ev.inAppEnabled)}
                          onChange={(e) => patchDraftEvent(ev.eventKey, { inAppEnabled: e.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2 text-center" title={emailBlocked ? channelsMap.get('EMAIL')?.platformLockedReason : ''}>
                        <input
                          type="checkbox"
                          disabled={emailBlocked}
                          checked={Boolean(ev.emailEnabled)}
                          onChange={(e) => patchDraftEvent(ev.eventKey, { emailEnabled: e.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2 text-center" title={waBlocked ? channelsMap.get('WHATSAPP')?.platformLockedReason : ''}>
                        <input
                          type="checkbox"
                          disabled={waBlocked}
                          checked={Boolean(ev.whatsappEnabled)}
                          onChange={(e) => patchDraftEvent(ev.eventKey, { whatsappEnabled: e.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2 text-center" title={pushBlocked ? 'Push channel disabled globally until provider & registrations configured' : ''}>
                        <input
                          type="checkbox"
                          disabled={pushBlocked}
                          checked={Boolean(ev.pushEnabled)}
                          onChange={(e) => patchDraftEvent(ev.eventKey, { pushEnabled: e.target.checked })}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex gap-1">
                          <select
                            value={ev.deliveryTiming}
                            onChange={(e) => patchDraftEvent(ev.eventKey, { deliveryTiming: e.target.value })}
                            className="rounded border px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <option value="IMMEDIATE">Immediate</option>
                            <option value="DELAYED">Delayed</option>
                            <option value="NEXT_WINDOW">Next Window</option>
                          </select>
                          <select
                            value={ev.priority}
                            onChange={(e) => patchDraftEvent(ev.eventKey, { priority: e.target.value })}
                            className="rounded border px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                          >
                            <option value="LOW">LOW</option>
                            <option value="MEDIUM">MEDIUM</option>
                            <option value="HIGH">HIGH</option>
                            <option value="URGENT">URGENT</option>
                          </select>
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${ev.classification === 'MANDATORY' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                          {ev.classification}
                        </span>
                      </td>
                      <td className="px-2 py-2">
                        <button
                          onClick={async () => {
                            setEffectivePreview({
                              eventKey: ev.eventKey,
                              ...(await workspaceNotificationsApi.previewEffective(workspaceId, ev.eventKey)),
                            });
                          }}
                          className="text-[11px] text-indigo-600 underline"
                        >
                          Preview
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {effectivePreview && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3 text-xs">
              <div className="flex items-center justify-between font-semibold text-indigo-900">
                <span>Effective Policy Preview: {effectivePreview.eventKey}</span>
                <button onClick={() => setEffectivePreview(null)} className="underline">Close</button>
              </div>
              <p className="mt-1">Allowed Channels: {effectivePreview.allowedChannels?.join(', ') || 'None'}</p>
              {Object.keys(effectivePreview.blockedReasons || {}).length > 0 && (
                <p className="mt-1 text-slate-600">
                  Restricted: {Object.entries(effectivePreview.blockedReasons).map(([k, v]) => `${k} (${v})`).join(' · ')}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* 3. CHANNELS */}
      {tab === 'channels' && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {policy.channels.map((ch: any) => (
            <div key={ch.channel} className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{ch.channel}</span>
                  {!ch.workspaceAvailable && <Lock className="h-3.5 w-3.5 text-red-500" />}
                </div>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    disabled={!ch.workspaceAvailable}
                    checked={Boolean(ch.workspaceEnabled)}
                    onChange={(e) => void saveGeneral({ channelToggles: [{ channel: ch.channel, isEnabled: e.target.checked }] })}
                  />
                  Enabled
                </label>
              </div>
              {ch.platformLockedReason ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-700">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  {ch.platformLockedReason}
                </p>
              ) : (
                <p className="mt-2 text-xs text-slate-500">
                  Daily limit: {ch.dailyLimit ?? 'Unlimited'} · Monthly limit: {ch.monthlyLimit ?? 'Unlimited'} · Rate: {ch.rateLimitPerMinute ?? '—'}/min
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 4. RECIPIENTS */}
      {tab === 'recipients' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold">Workspace Recipient Catalog & Default Targets</h3>
          <p className="mt-1 text-xs text-slate-500">
            Select dynamic organizational roles evaluated at dispatch time with strict workspace & private-resource isolation.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-3">
            {recipientsCatalog.map((r) => {
              const checked = (settings.defaultRecipients || []).includes(r.key);
              return (
                <label key={r.key} className="flex items-start gap-2 rounded-lg border p-2.5 text-xs dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...(settings.defaultRecipients || []), r.key]
                        : (settings.defaultRecipients || []).filter((k: string) => k !== r.key);
                      setPolicy({ ...policy, settings: { ...settings, defaultRecipients: next } });
                    }}
                  />
                  <div>
                    <div className="font-semibold">{r.label}</div>
                    <div className="text-[11px] text-slate-500">{r.description}</div>
                  </div>
                </label>
              );
            })}
          </div>
          <button
            onClick={() => void saveGeneral({ defaultRecipients: settings.defaultRecipients })}
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Save Default Recipients
          </button>
        </div>
      )}

      {/* 5. NOTIFICATION RULES */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold">Create Scoped Notification Rule</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
              <FieldInput label="Rule Name" value={ruleForm.name} onChange={(v) => setRuleForm({ ...ruleForm, name: v })} placeholder="High Priority Dept Escalation" />
              <FieldSelect
                label="Trigger Event"
                value={ruleForm.eventKey}
                onChange={(v) => setRuleForm({ ...ruleForm, eventKey: v })}
                options={(policy.eventMatrix || []).map((e: any) => [e.eventKey, e.displayName])}
              />
              <FieldSelect
                label="Condition Operator"
                value={ruleForm.logicalOperator}
                onChange={(v) => setRuleForm({ ...ruleForm, logicalOperator: v as any })}
                options={[['AND', 'ALL conditions match (AND)'], ['OR', 'ANY condition matches (OR)']]}
              />
              <FieldSelect
                label="Scope"
                value={ruleForm.scopeType}
                onChange={(v) => setRuleForm({ ...ruleForm, scopeType: v as any })}
                options={[['WORKSPACE', 'Workspace-wide'], ['DEPARTMENT', 'Specific Department'], ['PROJECT', 'Specific Project']]}
              />
              <FieldSelect
                label="Condition Field"
                value={ruleForm.condField}
                onChange={(v) => setRuleForm({ ...ruleForm, condField: v })}
                options={[['priority', 'Priority'], ['status', 'Status'], ['departmentId', 'Department ID'], ['projectId', 'Project ID'], ['tags', 'Tags'], ['workingHours', 'Working Hours']]}
              />
              <FieldSelect
                label="Comparison"
                value={ruleForm.condOperator}
                onChange={(v) => setRuleForm({ ...ruleForm, condOperator: v })}
                options={[['EQUALS', 'Equals'], ['NOT_EQUALS', 'Not Equals'], ['IN', 'In List'], ['CONTAINS', 'Contains'], ['IS_EMPTY', 'Is Empty'], ['WITHIN_HOURS', 'Within Hours']]}
              />
              <FieldInput label="Match Value" value={ruleForm.condValue} onChange={(v) => setRuleForm({ ...ruleForm, condValue: v })} placeholder="URGENT" />
              <FieldSelect
                label="Delivery Timing"
                value={ruleForm.deliveryTiming}
                onChange={(v) => setRuleForm({ ...ruleForm, deliveryTiming: v })}
                options={[['IMMEDIATE', 'Immediate'], ['DELAY_MINUTES', 'Delay N Minutes'], ['AT_LOCAL_TIME', 'At Specific Local Time']]}
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <span className="font-semibold">Channels:</span>
              {['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'].map((c) => (
                <label key={c} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={ruleForm.channels.includes(c)}
                    onChange={(e) => {
                      const next = e.target.checked
                        ? [...ruleForm.channels, c]
                        : ruleForm.channels.filter((x) => x !== c);
                      setRuleForm({ ...ruleForm, channels: next });
                    }}
                  />
                  {c}
                </label>
              ))}
            </div>

            <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
              <h4 className="mb-2 text-xs font-semibold">Recipients</h4>
              <NotificationAudienceBuilder
                workspaceId={workspaceId}
                eventKey={ruleForm.eventKey}
                channels={ruleForm.channels}
                value={{ recipientTypes: ruleForm.recipientTypes, audience: ruleForm.audience }}
                onChange={(v) => setRuleForm({ ...ruleForm, recipientTypes: v.recipientTypes, audience: v.audience })}
              />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  if (ruleForm.recipientTypes.length === 0) {
                    flash('err', 'Choose at least one recipient audience.');
                    return;
                  }
                  try {
                    await workspaceNotificationsApi.createRule(workspaceId, {
                      name: ruleForm.name || 'Custom Notification Rule',
                      eventKey: ruleForm.eventKey,
                      logicalOperator: ruleForm.logicalOperator,
                      scopeType: ruleForm.scopeType,
                      conditions: [{ field: ruleForm.condField, operator: ruleForm.condOperator, value: ruleForm.condValue }],
                      actions: [
                        {
                          recipientTypes: ruleForm.recipientTypes,
                          audience: ruleForm.audience,
                          channels: ruleForm.channels,
                          deliveryTiming: ruleForm.deliveryTiming,
                          delayMinutes: Number(ruleForm.delayMinutes || 0),
                        },
                      ],
                    });
                    flash('ok', 'Created notification rule.');
                    setRules(await workspaceNotificationsApi.listRules(workspaceId));
                  } catch (e: any) {
                    flash('err', e?.message || 'Failed creating rule');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Create Rule
              </button>
              <button
                onClick={async () => {
                  const res = await workspaceNotificationsApi.testRule(workspaceId, {
                    logicalOperator: ruleForm.logicalOperator,
                    conditions: [{ field: ruleForm.condField, operator: ruleForm.condOperator, value: ruleForm.condValue }],
                    actions: [{ recipientTypes: ruleForm.recipientTypes, audience: ruleForm.audience, channels: ruleForm.channels }],
                    sampleFacts: { [ruleForm.condField]: ruleForm.condValue },
                  });
                  setRuleTestResult(res);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium"
              >
                <Play className="h-3.5 w-3.5" /> Dry-Run Test Rule
              </button>
            </div>

            {ruleTestResult && (
              <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-800">
                Test Result: <strong>{ruleTestResult.overallMatched ? 'MATCHED' : 'NOT MATCHED'}</strong> · Resolved Recipients: {ruleTestResult.previewRecipientsCount}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold mb-3">Active & Paused Rules</h3>
            {rules.length === 0 ? (
              <p className="text-xs text-slate-500">No scoped notification rules created yet.</p>
            ) : (
              <div className="space-y-2">
                {rules.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs dark:border-slate-800">
                    <div>
                      <div className="font-semibold">{r.name} <span className="text-slate-400">({r.eventKey})</span></div>
                      <div className="text-[11px] text-slate-500">Status: {r.status} · Operator: {r.logicalOperator} · Scope: {r.scopeType}</div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={async () => {
                          await workspaceNotificationsApi.toggleRuleStatus(workspaceId, r.id, r.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE');
                          setRules(await workspaceNotificationsApi.listRules(workspaceId));
                        }}
                        className="rounded border px-2 py-1"
                      >
                        {r.status === 'ACTIVE' ? 'Pause' : 'Activate'}
                      </button>
                      <button
                        onClick={async () => {
                          await workspaceNotificationsApi.duplicateRule(workspaceId, r.id);
                          setRules(await workspaceNotificationsApi.listRules(workspaceId));
                        }}
                        className="rounded border px-2 py-1"
                      >
                        Duplicate
                      </button>
                      <button
                        onClick={async () => {
                          await workspaceNotificationsApi.deleteRule(workspaceId, r.id);
                          setRules(await workspaceNotificationsApi.listRules(workspaceId));
                        }}
                        className="rounded border px-2 py-1 text-red-600"
                      >
                        Archive
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 6. REMINDERS */}
      {tab === 'reminders' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold">Workspace Task & Milestone Reminder Policy</h3>
          <p className="mt-1 text-xs text-slate-500">
            Task & deadline reminders flow directly through the Centralized Notification Engine so workspace channel permissions, quiet hours, email/WhatsApp templates, and quotas apply uniformly.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-lg border p-3 text-xs dark:border-slate-800">
              <div className="font-semibold">Automatic Overdue & Due-Soon Sweep</div>
              <p className="mt-1 text-slate-500">Enrolls due-soon, due-today, and overdue tasks, project deadlines, milestones, and pending approvals into matching reminder & escalation policies automatically.</p>
            </div>
            <div className="rounded-lg border p-3 text-xs dark:border-slate-800">
              <div className="font-semibold">Task Completed Auto-Cancellation</div>
              <p className="mt-1 text-slate-500">Completing, archiving, or cancelling a task immediately cancels pending deferred reminders and stops active escalation chains.</p>
            </div>
          </div>
        </div>
      )}

      {/* 7. ESCALATIONS */}
      {tab === 'escalations' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold">Create Multi-Level Escalation Policy</h3>
            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
              <FieldInput label="Policy Name" value={escForm.name} onChange={(v) => setEscForm({ ...escForm, name: v })} placeholder="Overdue High Priority Escalation" />
              <FieldSelect
                label="Trigger Event"
                value={escForm.eventKey}
                onChange={(v) => setEscForm({ ...escForm, eventKey: v })}
                options={[['task.overdue', 'Task Overdue'], ['approval.overdue', 'Approval Overdue'], ['approval.pending', 'Pending Approval Delay']]}
              />
              <FieldInput label="Level 1 Delay (Minutes)" type="number" value={escForm.delayMinutes} onChange={(v) => setEscForm({ ...escForm, delayMinutes: v })} />
              <FieldInput label="Max Attempts" type="number" value={escForm.maxAttempts} onChange={(v) => setEscForm({ ...escForm, maxAttempts: v })} />
            </div>
            <button
              onClick={async () => {
                await workspaceNotificationsApi.createEscalation(workspaceId, {
                  name: escForm.name || 'Default Overdue Escalation',
                  eventKey: escForm.eventKey,
                  levels: [
                    {
                      level: 1,
                      delayMinutes: Number(escForm.delayMinutes || 60),
                      maxAttempts: Number(escForm.maxAttempts || 2),
                      repeatIntervalMinutes: 60,
                      recipientTypes: escForm.recipientTypes,
                      channels: escForm.channels,
                      priorityOverride: 'URGENT',
                    },
                  ],
                });
                flash('ok', 'Created multi-level escalation policy.');
                setEscalations(await workspaceNotificationsApi.listEscalations(workspaceId));
              }}
              className="mt-3 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
            >
              Add Escalation Policy
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold mb-2">Configured Escalation Policies ({escalations.policies.length})</h3>
            {escalations.policies.map((p) => (
              <div key={p.id} className="mb-2 flex items-center justify-between rounded-lg border p-3 text-xs dark:border-slate-800">
                <div>
                  <div className="font-semibold">{p.name} <span className="text-slate-400">({p.eventKey})</span></div>
                  <div className="text-slate-500">Stop on: {p.stopConditions?.join(', ')} · Levels: {p.levels?.length || 0}</div>
                </div>
                <button
                  onClick={async () => {
                    await workspaceNotificationsApi.deleteEscalation(workspaceId, p.id);
                    setEscalations(await workspaceNotificationsApi.listEscalations(workspaceId));
                  }}
                  className="text-red-600 hover:underline"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 8. QUIET HOURS */}
      {tab === 'quiet-hours' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold">Workspace Quiet Hours Schedule</h3>
          <p className="mt-1 text-xs text-slate-500">
            Non-mandatory alerts during workspace quiet hours are deferred in recipient or workspace timezone unless urgent categories override.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
            <FieldInput label="Quiet Start (HH:mm)" value={settings.quietStartTime} onChange={(v) => setPolicy({ ...policy, settings: { ...settings, quietStartTime: v } })} />
            <FieldInput label="Quiet End (HH:mm)" value={settings.quietEndTime} onChange={(v) => setPolicy({ ...policy, settings: { ...settings, quietEndTime: v } })} />
            <FieldInput label="Timezone (IANA)" value={settings.quietTimezone} onChange={(v) => setPolicy({ ...policy, settings: { ...settings, quietTimezone: v } })} />
            <FieldInput label="Working Days (1=Mon..7=Sun)" value={settings.quietWorkingDays} onChange={(v) => setPolicy({ ...policy, settings: { ...settings, quietWorkingDays: v } })} />
          </div>
          <label className="mt-3 flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              checked={Boolean(settings.quietHoursEnabled)}
              onChange={(e) => setPolicy({ ...policy, settings: { ...settings, quietHoursEnabled: e.target.checked } })}
            />
            Enforce Workspace Quiet Hours Window
          </label>
          <button
            onClick={() =>
              void saveGeneral({
                quietHoursEnabled: settings.quietHoursEnabled,
                quietStartTime: settings.quietStartTime,
                quietEndTime: settings.quietEndTime,
                quietTimezone: settings.quietTimezone,
                quietWorkingDays: settings.quietWorkingDays,
              })
            }
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Save Workspace Quiet Hours
          </button>
        </div>
      )}

      {/* 9. TEMPLATES */}
      {tab === 'templates' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold">Customize Workspace Email / In-App Template</h3>
            <p className="text-[11px] text-slate-500">Approved WhatsApp templates can only be customized by the Platform Super Admin.</p>
            <FieldSelect
              label="Event"
              value={tplForm.eventKey}
              onChange={(v) => setTplForm({ ...tplForm, eventKey: v })}
              options={(policy.eventMatrix || []).map((e: any) => [e.eventKey, e.displayName])}
            />
            <FieldSelect
              label="Channel"
              value={tplForm.channel}
              onChange={(v) => setTplForm({ ...tplForm, channel: v })}
              options={[['EMAIL', 'Email'], ['IN_APP', 'In-App']]}
            />
            <FieldInput label="Template Name" value={tplForm.name} onChange={(v) => setTplForm({ ...tplForm, name: v })} />
            {tplForm.channel === 'EMAIL' && (
              <FieldInput label="Email Subject" value={tplForm.subject} onChange={(v) => setTplForm({ ...tplForm, subject: v })} />
            )}
            <FieldInput label="Title Template" value={tplForm.titleTemplate} onChange={(v) => setTplForm({ ...tplForm, titleTemplate: v })} />
            <FieldInput label="Body Template" value={tplForm.bodyTemplate} onChange={(v) => setTplForm({ ...tplForm, bodyTemplate: v })} />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    await workspaceNotificationsApi.upsertTemplate(workspaceId, tplForm);
                    flash('ok', 'Saved workspace template override.');
                    setTemplates(await workspaceNotificationsApi.listTemplates(workspaceId));
                  } catch (e: any) {
                    flash('err', e?.message || 'Template update blocked');
                  }
                }}
                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
              >
                Save Override
              </button>
              <button
                onClick={async () => setTplPreview(await workspaceNotificationsApi.previewTemplate(workspaceId, tplForm))}
                className="rounded-lg border px-3 py-2 text-xs font-medium"
              >
                Preview
              </button>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-sm font-semibold">Workspace & Inherited Templates ({templates.length})</h3>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {templates.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-lg border p-2.5 text-xs dark:border-slate-800">
                  <div>
                    <div className="font-semibold">{t.name}</div>
                    <div className="text-[11px] text-slate-500">{t.eventKey} · {t.channel} · {t.scopeKey === 'PLATFORM' ? 'Platform Inherited' : 'Workspace Override'}</div>
                  </div>
                  {t.scopeKey === workspaceId && (
                    <button
                      onClick={async () => {
                        await workspaceNotificationsApi.resetTemplate(workspaceId, t.id);
                        setTemplates(await workspaceNotificationsApi.listTemplates(workspaceId));
                        flash('ok', 'Reverted to platform default.');
                      }}
                      className="text-red-600 underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
              ))}
            </div>
            {tplPreview && (
              <div className="rounded-lg border bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800">
                <div className="font-semibold">{tplPreview.subject || tplPreview.title}</div>
                <p className="mt-1">{tplPreview.body}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 10. DELIVERY HISTORY */}
      {tab === 'history' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Workspace Notification Delivery History</h3>
            <button
              onClick={async () => setDeliveries((await workspaceNotificationsApi.listDeliveries(workspaceId)).items || [])}
              className="inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b text-[11px] uppercase text-slate-500 dark:border-slate-800">
                <tr>
                  <th className="py-2">Event</th>
                  <th className="py-2">Channel</th>
                  <th className="py-2">Recipient</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Detail / Message ID</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-slate-800">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2">{d.eventKey}</td>
                    <td className="py-2">{d.channel}</td>
                    <td className="py-2 font-mono text-[11px]">{d.recipientMasked}</td>
                    <td className="py-2"><span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium">{d.status === 'UNKNOWN_OUTCOME' ? 'Outcome unknown' : d.status}</span></td>
                    <td className="py-2 text-slate-500">{d.errorMessage || d.providerMessageId || '—'}</td>
                    <td className="py-2">
                      {(d.status === 'FAILED' || d.status === 'UNKNOWN_OUTCOME') && (
                        <button
                          onClick={async () => {
                            // The provider may already have this message: retrying an unknown outcome can send it twice.
                            if (
                              d.status === 'UNKNOWN_OUTCOME' &&
                              !window.confirm('The provider did not say whether it sent this message. Retrying may deliver it twice. Retry anyway?')
                            ) {
                              return;
                            }
                            await workspaceNotificationsApi.retryDelivery(workspaceId, d.id);
                            setDeliveries((await workspaceNotificationsApi.listDeliveries(workspaceId)).items || []);
                            flash('ok', 'Retried delivery.');
                          }}
                          className="text-indigo-600 underline"
                        >
                          Retry
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {deliveries.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">No delivery history recorded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 11. USAGE */}
      {tab === 'usage' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="text-sm font-semibold mb-3">Workspace Notification Usage & Quota Accounting</h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-lg border p-3 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Total Generated</div>
              <div className="text-lg font-bold">{usage?.analytics?.totalGenerated || 0}</div>
            </div>
            <div className="rounded-lg border p-3 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Total Sent</div>
              <div className="text-lg font-bold">{usage?.analytics?.totalSent || 0}</div>
            </div>
            <div className="rounded-lg border p-3 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Confirmed Delivered</div>
              <div className="text-lg font-bold text-emerald-600">{usage?.analytics?.confirmedDelivered || 0}</div>
            </div>
            <div className="rounded-lg border p-3 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">Failed</div>
              <div className="text-lg font-bold text-red-600">{usage?.analytics?.failed || 0}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FieldInput({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; type?: string }) {
  return (
    <label className="block text-xs">
      <span className="font-medium text-slate-700 dark:text-slate-300">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
      />
    </label>
  );
}

function FieldSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <label className="block text-xs">
      <span className="font-medium text-slate-700 dark:text-slate-300">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
      >
        {options.map(([k, lbl]) => (
          <option key={k} value={k}>{lbl}</option>
        ))}
      </select>
    </label>
  );
}
