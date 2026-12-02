'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { notificationsApi, QuietHours } from '@/lib/api/notifications.api';
import { Bell, Lock, Moon, Smartphone, ShieldCheck } from 'lucide-react';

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
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [moduleFilter, setModuleFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [prefRes, qh, dev] = await Promise.all([
        notificationsApi.getPreferences(workspaceId),
        notificationsApi.getQuietHours(),
        notificationsApi.listDevices().catch(() => []),
      ]);
      setMatrix(prefRes.preferences || []);
      setConsents(prefRes.consents || []);
      setQuiet(qh);
      setDevices(dev);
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

      {/* Registered Push Devices */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Smartphone className="h-4 w-4 text-indigo-600" />
          Registered Push Devices ({devices.length})
        </div>
        {devices.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No browser or mobile push device tokens registered yet.</p>
        ) : (
          <div className="mt-3 space-y-2 text-xs">
            {devices.map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded-lg border p-2.5 dark:border-slate-800">
                <div>
                  <span className="font-semibold">{d.platform}</span> · {d.deviceName || d.deviceModel || d.providerType}
                </div>
                <button
                  onClick={async () => {
                    await notificationsApi.removeDevice(d.id);
                    void load();
                  }}
                  className="text-red-600 underline"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
