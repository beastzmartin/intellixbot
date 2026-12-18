'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { notificationsApi, QuietHours, NotificationMute } from '@/lib/api/notifications.api';
import { Bell, BellOff, Lock, Moon, Smartphone, ShieldCheck } from 'lucide-react';
import { WebPushState, disableWebPush, enableWebPush, getWebPushState } from '@/lib/notifications/webPush';
import { formatRelativeTime } from '@/lib/notifications/inbox';

export function NotificationPreferencesTab({ workspaceId }: { workspaceId?: string }) {
  const [matrix, setMatrix] = useState<any[]>([]);
  const [quiet, setQuiet] = useState<QuietHours>({
    enabled: false,
    startTime: '22:00',
    endTime: '08:00',
    daysOfWeek: '1,2,3,4,5',
    timezone: 'UTC',
    weekendPreference: 'NONE',
    digestEnabled: false,
    digestFrequency: 'DAILY',
    digestTime: '09:00',
    soundEnabled: true,
  });
  const [consents, setConsents] = useState<any[]>([]);
  const [devices, setDevices] = useState<any[]>([]);
  const [subscriptions, setSubscriptions] = useState<
    Array<{ id: string; userId: string; endpoint: string; platform: string; createdAt?: string; updatedAt?: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [moduleFilter, setModuleFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [prefRes, qh, dev, subs] = await Promise.all([
        notificationsApi.getPreferences(workspaceId),
        notificationsApi.getQuietHours(),
        notificationsApi.listDevices().catch(() => []),
        notificationsApi.listPushSubscriptions().catch(() => []),
      ]);
      setMatrix(prefRes.preferences || []);
      setConsents(prefRes.consents || []);
      setQuiet(qh);
      setDevices(dev);
      setSubscriptions(Array.isArray(subs) ? subs : []);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePref = async (ev: any, ch: any, enabled: boolean) => {
    try {
      await notificationsApi.updatePreferences(
        [
          {
            workspaceId: workspaceId || null,
            channel: ch.channel,
            category: ev.category,
            eventKey: ev.eventKey,
            enabled,
          },
        ],
        workspaceId,
      );
      setMsg(`Updated ${ev.displayName} (${ch.channel}).`);
      void load();
    } catch (e: any) {
      setMsg(e?.message || 'Cannot modify locked preference.');
    }
  };

  const toggleConsent = async (channel: 'WHATSAPP' | 'EMAIL' | 'WEB_PUSH' | 'MOBILE_PUSH', optIn: boolean) => {
    await notificationsApi.updateConsent({
      workspaceId: workspaceId || null,
      channel,
      category: 'ALL',
      status: optIn ? 'OPTED_IN' : 'OPTED_OUT',
    });
    setMsg(`Updated ${channel} communication consent to ${optIn ? 'Opted In' : 'Opted Out'}.`);
    void load();
  };

  if (loading) {
    return <div className="p-4 text-xs text-slate-500">Loading personal notification preferences...</div>;
  }

  const filtered = matrix.filter((e) => !moduleFilter || e.module === moduleFilter);

  const consentStatus = (ch: string) => {
    const found = consents.find((c) => c.channel === ch);
    return found?.status !== 'OPTED_OUT';
  };

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-800">
          {msg}
        </div>
      )}

      {/* Channel Consents & Digest */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-indigo-600" />
            Channel Consent & Opt-Out Controls
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Respects privacy opt-out even across escalated policies. WhatsApp login OTPs remain strictly separate for account access.
          </p>
          <div className="mt-3 space-y-2 text-xs">
            {(['WHATSAPP', 'EMAIL', 'WEB_PUSH', 'MOBILE_PUSH'] as const).map((ch) => (
              <label key={ch} className="flex items-center justify-between rounded-lg border p-2.5 dark:border-slate-800">
                <span className="font-medium">{ch} Notifications Consent</span>
                <input
                  type="checkbox"
                  checked={consentStatus(ch)}
                  onChange={(e) => void toggleConsent(ch, e.target.checked)}
                />
              </label>
            ))}
          </div>
        </div>

        {/* Quiet Hours & Digest */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Moon className="h-4 w-4 text-indigo-600" />
              Quiet Hours & Digest Delivery
            </div>
            <label className="flex items-center gap-1.5 text-xs font-medium">
              <input
                type="checkbox"
                checked={quiet.enabled}
                onChange={(e) => setQuiet({ ...quiet, enabled: e.target.checked })}
              />
              Enable Quiet Hours
            </label>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <label>
              <span>Start Time</span>
              <input
                type="time"
                value={quiet.startTime}
                onChange={(e) => setQuiet({ ...quiet, startTime: e.target.value })}
                className="mt-1 w-full rounded border px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <label>
              <span>End Time</span>
              <input
                type="time"
                value={quiet.endTime}
                onChange={(e) => setQuiet({ ...quiet, endTime: e.target.value })}
                className="mt-1 w-full rounded border px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <label>
              <span>Timezone</span>
              <input
                value={quiet.timezone}
                onChange={(e) => setQuiet({ ...quiet, timezone: e.target.value })}
                className="mt-1 w-full rounded border px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <label>
              <span>Email Digest Mode</span>
              <select
                value={quiet.digestEnabled ? quiet.digestFrequency || 'DAILY' : 'INSTANT'}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuiet({
                    ...quiet,
                    digestEnabled: val !== 'INSTANT',
                    digestFrequency: val === 'WEEKLY' ? 'WEEKLY' : 'DAILY',
                  });
                }}
                className="mt-1 w-full rounded border px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="INSTANT">Instant Delivery</option>
                <option value="DAILY">Daily Digest</option>
                <option value="WEEKLY">Weekly Digest</option>
              </select>
            </label>
          </div>
          <div className="mt-3 flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={quiet.soundEnabled ?? true}
                onChange={(e) => setQuiet({ ...quiet, soundEnabled: e.target.checked })}
              />
              Play In-App Sound Alerts
            </label>
            <button
              onClick={async () => {
                await notificationsApi.updateQuietHours(quiet);
                setMsg('Saved quiet hours & digest schedule.');
              }}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Save Quiet Hours
            </button>
          </div>
        </div>
      </div>

      {/* Per-Event Preference Matrix */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Bell className="h-4 w-4 text-indigo-600" />
            Notification Preferences Matrix
          </div>
          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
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

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b text-[11px] uppercase text-slate-500 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Event</th>
                <th className="px-2 py-2 text-center">In-App</th>
                <th className="px-2 py-2 text-center">Email</th>
                <th className="px-2 py-2 text-center">WhatsApp</th>
                <th className="px-2 py-2 text-center">Web Push</th>
                <th className="px-2 py-2 text-center">Mobile Push</th>
              </tr>
            </thead>
            <tbody className="divide-y dark:divide-slate-800">
              {filtered.map((ev) => (
                <tr key={ev.eventKey}>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-1.5 font-medium">
                      {ev.displayName}
                      {ev.isMandatory && (
                        <span title="Mandatory">
                          <Lock className="h-3 w-3 text-amber-500" />
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{ev.module}</div>
                  </td>
                  {(ev.channels || []).map((ch: any) => (
                    <td key={ch.channel} className="px-2 py-2 text-center" title={ch.lockedReason || ''}>
                      <input
                        type="checkbox"
                        disabled={ch.locked}
                        checked={Boolean(ch.enabled)}
                        onChange={(e) => void togglePref(ev, ch, e.target.checked)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <PushAndDevicesSection devices={devices} subscriptions={subscriptions} onChanged={load} />
      <MutedItemsSection workspaceId={workspaceId} />
    </div>
  );
}

const WEB_PUSH_COPY: Record<WebPushState['kind'], string> = {
  unsupported: 'This browser cannot show push notifications.',
  'server-off': 'Browser notifications are not switched on for this platform yet.',
  denied: 'Notifications are blocked for this site. Allow them in your browser settings, then reload.',
  off: 'Get a desktop notification when something needs you, even with this tab in the background.',
  on: 'This browser shows desktop notifications.',
};

function formatEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host || endpoint;
  } catch {
    return endpoint;
  }
}

function PushAndDevicesSection({
  devices,
  subscriptions,
  onChanged,
}: {
  devices: any[];
  subscriptions: Array<{ id: string; userId: string; endpoint: string; platform: string; createdAt?: string; updatedAt?: string }>;
  onChanged: () => void | Promise<void>;
}) {
  const [state, setState] = useState<WebPushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void getWebPushState().then(setState).catch(() => setState({ kind: 'unsupported' }));
  }, []);

  const toggle = async () => {
    if (state?.kind === 'denied') return;
    setBusy(true);
    setErr(null);
    try {
      const next = state?.kind === 'on' ? await disableWebPush() : await enableWebPush();
      setState(next);
      await onChanged();
    } catch (e: any) {
      setErr(e?.message || 'Browser notifications could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  const expiredDevices = devices.filter((d) => d.status && d.status !== 'ACTIVE');

  const cleanupExpiredDevices = async () => {
    setBusy(true);
    setErr(null);
    try {
      for (const d of expiredDevices) {
        await notificationsApi.removeDevice(d.id).catch(() => undefined);
      }
      await onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Smartphone className="h-4 w-4 text-indigo-600" />
          Push notifications and devices
        </div>
        {expiredDevices.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void cleanupExpiredDevices()}
            className="text-xs font-medium text-indigo-600 hover:underline disabled:opacity-60"
          >
            Clean up {expiredDevices.length} inactive
          </button>
        )}
      </div>

      <div className="mt-3 flex flex-col gap-2 rounded-lg border p-3 text-xs dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-medium text-slate-900 dark:text-slate-100">This browser</p>
          <p className="text-slate-500">{state ? WEB_PUSH_COPY[state.kind] : 'Checking…'}</p>
          {err && <p className="mt-1 text-red-600">{err}</p>}
        </div>
        {(state?.kind === 'on' || state?.kind === 'off') && (
          <button
            onClick={() => void toggle()}
            disabled={busy}
            className={`shrink-0 rounded-md px-3 py-1.5 font-medium ${
              state.kind === 'on' ? 'border border-slate-300 text-slate-700 dark:border-slate-700 dark:text-slate-200' : 'bg-indigo-600 text-white'
            } disabled:opacity-60`}
          >
            {busy ? 'Working…' : state.kind === 'on' ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </div>

      {subscriptions.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Web push subscriptions ({subscriptions.length})
          </p>
          <ul className="mt-2 space-y-2 text-xs">
            {subscriptions.map((s) => {
              const isCurrent = state?.kind === 'on' && state.subscriptionId === s.id;
              return (
                <li key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-2.5 dark:border-slate-800">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {formatEndpointHost(s.endpoint)}
                      {isCurrent ? ' (this browser)' : ''}
                    </p>
                    <p className="text-slate-500">
                      {s.platform || 'WEB'}
                      {s.updatedAt ? ` · synced ${formatRelativeTime(s.updatedAt)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setBusy(true);
                      try {
                        if (isCurrent) {
                          setState(await disableWebPush());
                        } else {
                          await notificationsApi.deletePushSubscription(s.id).catch(() => undefined);
                        }
                        await onChanged();
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="shrink-0 text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <p className="mt-4 text-xs font-medium text-slate-700 dark:text-slate-300">Signed-in devices ({devices.length})</p>
      {devices.length === 0 ? (
        <p className="mt-1 text-xs text-slate-500">No browser or phone is registered for push yet. Turn on notifications in the mobile app or above.</p>
      ) : (
        <ul className="mt-2 space-y-2 text-xs">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 rounded-lg border p-2.5 dark:border-slate-800">
              <div className="min-w-0">
                <p className="truncate font-medium">{d.deviceName || d.deviceModel || (d.platform === 'WEB' ? 'Browser' : d.platform)}</p>
                <p className="text-slate-500">
                  {d.platform === 'WEB' ? 'Browser' : d.platform === 'IOS' ? 'iPhone or iPad' : 'Android'}
                  {d.appVersion ? ` · app ${d.appVersion}` : ''}
                  {d.environment && d.environment !== 'production' ? ` · ${d.environment}` : ''}
                  {d.lastSeenAt ? ` · last seen ${formatRelativeTime(d.lastSeenAt)}` : ''}
                  {d.status && d.status !== 'ACTIVE' ? ` · ${String(d.status).toLowerCase()}` : ''}
                </p>
              </div>
              <button
                onClick={async () => {
                  await notificationsApi.removeDevice(d.id).catch(() => undefined);
                  await onChanged();
                }}
                className="shrink-0 text-red-600 hover:underline"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MutedItemsSection({ workspaceId }: { workspaceId?: string }) {
  const [mutes, setMutes] = useState<NotificationMute[] | null>(null);

  const load = useCallback(async () => {
    setMutes(await notificationsApi.listMutes(workspaceId).catch(() => []));
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <BellOff className="h-4 w-4 text-indigo-600" />
        Muted items
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Muted tasks, projects and approvals stay quiet. Notifications your workspace marks as required still arrive.
      </p>
      {mutes === null ? (
        <p className="mt-2 text-xs text-slate-500">Loading…</p>
      ) : mutes.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">Nothing is muted. Mute an item from its notification in the inbox.</p>
      ) : (
        <ul className="mt-3 space-y-2 text-xs">
          {mutes.map((m) => (
            <li key={m.id} className="flex items-center justify-between rounded-lg border p-2.5 dark:border-slate-800">
              <span>
                <span className="font-medium">{m.label || 'An item you can no longer open'}</span>
                <span className="ml-1 text-slate-500 capitalize">{m.resourceType.toLowerCase()} · </span>
                <span className="text-slate-500">
                  {m.mutedUntil ? `until ${new Date(m.mutedUntil).toLocaleString()}` : 'until you unmute it'}
                </span>
              </span>
              <button
                onClick={async () => {
                  await notificationsApi.unmuteResource(m.id).catch(() => undefined);
                  void load();
                }}
                className="text-indigo-600 hover:underline"
              >
                Unmute
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
