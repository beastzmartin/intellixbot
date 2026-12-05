'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { inputCls, Unavailable, useLocationModule } from '@/components/location-intel/LocationShell';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { rbacApi } from '@/lib/api/rbac.api';
import { invalidateLocationNav } from '@/lib/location-intel/useLocationNav';
import { DAY_SHORT, locationApi, Policy, SCHEDULE_LABEL, WorkspaceConfig } from '@/lib/location-intel/api';

type Target = { targetType: 'MEMBER' | 'DEPARTMENT' | 'ROLE'; targetId: string };

interface PolicyDraft {
  id?: string;
  version?: number;
  name: string;
  description: string;
  scheduleType: string;
  days: number[];
  start: string;
  end: string;
  timezone: string;
  movingIntervalSeconds: string;
  stationaryIntervalSeconds: string;
  priority: string;
  assignments: Target[];
}

const blankPolicy = (): PolicyDraft => ({
  name: '',
  description: '',
  scheduleType: 'WORKING_HOURS',
  days: [1, 2, 3, 4, 5],
  start: '09:00',
  end: '18:00',
  timezone: '',
  movingIntervalSeconds: '',
  stationaryIntervalSeconds: '',
  priority: '0',
  assignments: [],
});

const fromPolicy = (p: Policy): PolicyDraft => ({
  id: p.id,
  version: p.version,
  name: p.name,
  description: p.description ?? '',
  scheduleType: p.scheduleType,
  days: p.schedule ? Array.from(new Set(p.schedule.windows.map((w) => w.day))) : [1, 2, 3, 4, 5],
  start: p.schedule?.windows[0]?.start ?? '09:00',
  end: p.schedule?.windows[0]?.end ?? '18:00',
  timezone: p.schedule?.timezone ?? '',
  movingIntervalSeconds: p.movingIntervalSeconds ? String(p.movingIntervalSeconds) : '',
  stationaryIntervalSeconds: p.stationaryIntervalSeconds ? String(p.stationaryIntervalSeconds) : '',
  priority: String(p.priority),
  assignments: p.assignments.map((a) => ({ targetType: a.targetType, targetId: a.targetId })),
});

const NUMBER_FIELDS: Array<[keyof WorkspaceConfig, string, string]> = [
  ['movingIntervalSeconds', 'Reading interval while moving', 'seconds'],
  ['stationaryIntervalSeconds', 'Reading interval while still', 'seconds'],
  ['staleAfterSeconds', 'Mark a person offline after', 'seconds without a reading'],
  ['maxAccuracyMeters', 'Ignore readings less accurate than', 'metres'],
  ['retentionDays', 'Keep location data for', 'days'],
  ['stopRadiusMeters', 'A stop stays within', 'metres'],
  ['stopMinMinutes', 'A stop lasts at least', 'minutes'],
];

export default function LocationSettingsPage() {
  const { workspaceId, config, reload, can } = useLocationModule();
  const canManage = can('location_intel.settings_manage');
  const [form, setForm] = useState<WorkspaceConfig>(config.config);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [draft, setDraft] = useState<PolicyDraft | null>(null);
  const [members, setMembers] = useState<Array<{ id: string; name: string }>>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [roles, setRoles] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => setForm(config.config), [config.config]);

  const loadPolicies = useCallback(async () => {
    if (!canManage) return;
    try {
      const [p, m, d, r] = await Promise.all([
        locationApi.policies(workspaceId),
        workspacesApi.getMembers(workspaceId, { status: 'ACTIVE' }),
        workspacesApi.getDepartments(workspaceId),
        rbacApi.listWorkspaceRoles(workspaceId),
      ]);
      setPolicies(p);
      setMembers(m.map((x: any) => ({ id: x.userId, name: x.user?.displayName || x.user?.email || x.user?.phoneNumber || 'Member' })));
      setDepartments(d.map((x: any) => ({ id: x.id, name: x.name })));
      setRoles((r as any[]).map((x) => ({ id: x.id, name: x.name })));
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Policies could not be loaded.');
    }
  }, [workspaceId, canManage]);

  useEffect(() => {
    void loadPolicies();
  }, [loadPolicies]);

  if (!canManage) return <Unavailable title="No access to settings" body="Changing tracking settings needs the Manage Tracking Settings permission." />;

  const saveConfig = async (patch?: Partial<WorkspaceConfig>) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const body: Partial<WorkspaceConfig> & { expectedUpdatedAt?: string } = patch ?? {
        movingIntervalSeconds: Number(form.movingIntervalSeconds),
        stationaryIntervalSeconds: Number(form.stationaryIntervalSeconds),
        staleAfterSeconds: Number(form.staleAfterSeconds),
        maxAccuracyMeters: Number(form.maxAccuracyMeters),
        retentionDays: Number(form.retentionDays),
        stopRadiusMeters: Number(form.stopRadiusMeters),
        stopMinMinutes: Number(form.stopMinMinutes),
        allowEmployeePause: form.allowEmployeePause,
        heatmapEnabled: form.heatmapEnabled,
        googleMapsEnabled: form.googleMapsEnabled,
        estimatedRoutesEnabled: form.estimatedRoutesEnabled,
        managerVisibility: form.managerVisibility,
        disclosureText: form.disclosureText,
      };
      body.expectedUpdatedAt = config.config.updatedAt;
      const before = config.config.disclosureVersion;
      const r = await locationApi.updateConfig(workspaceId, body);
      invalidateLocationNav();
      await reload();
      setNotice(r.config.disclosureVersion !== before ? 'Saved. The disclosure changed, so everyone tracked must agree to the new version before recording resumes.' : 'Saved');
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Settings could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const savePolicy = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const weekly = ['WORKING_HOURS', 'CUSTOM'].includes(draft.scheduleType);
    const body: Record<string, unknown> = {
      name: draft.name.trim(),
      description: draft.description.trim() || null,
      scheduleType: draft.scheduleType,
      priority: Number(draft.priority) || 0,
      movingIntervalSeconds: draft.movingIntervalSeconds ? Number(draft.movingIntervalSeconds) : null,
      stationaryIntervalSeconds: draft.stationaryIntervalSeconds ? Number(draft.stationaryIntervalSeconds) : null,
      assignments: draft.assignments,
    };
    if (weekly) body.schedule = { timezone: draft.timezone || null, windows: draft.days.map((day) => ({ day, start: draft.start, end: draft.end })) };
    if (draft.version) body.version = draft.version;
    try {
      if (draft.id) await locationApi.updatePolicy(workspaceId, draft.id, body);
      else await locationApi.createPolicy(workspaceId, body);
      setDraft(null);
      await loadPolicies();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The policy could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const nameOf = (a: Target) =>
    (a.targetType === 'MEMBER' ? members : a.targetType === 'DEPARTMENT' ? departments : roles).find((x) => x.id === a.targetId)?.name ?? 'Unknown';

  return (
    <div className="p-6 grid grid-cols-1 xl:grid-cols-2 gap-8 max-w-[1400px]">
      <section className="space-y-6">
        <div className="rounded-xl border border-border bg-surface p-5 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-[14px] font-medium text-foreground">Location Intelligence in this workspace</h2>
            <p className="mt-1 text-xs text-muted-foreground leading-5">Turning it on records nothing by itself. People are recorded only when a policy covers them, during its schedule, after they agree to the disclosure.</p>
          </div>
          <Button variant={config.config.enabled ? 'outline' : 'primary'} loading={saving} onClick={() => saveConfig({ enabled: !config.config.enabled })}>
            {config.config.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        </div>

        <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
          <h2 className="text-[14px] font-medium text-foreground">Recording and detection</h2>
          {NUMBER_FIELDS.map(([key, label, unit]) => (
            <label key={key} className="grid grid-cols-[1fr_120px] items-center gap-3">
              <span className="text-[13px] text-foreground">{label} <span className="text-xs text-muted-foreground">({unit})</span></span>
              <input type="number" value={String(form[key] ?? '')} onChange={(e) => setForm({ ...form, [key]: e.target.value as any })} className={cn(inputCls, 'tabular-nums text-right')} />
            </label>
          ))}
          <p className="text-xs text-muted-foreground">Platform limits: intervals of at least {config.platformLimits.minIntervalSeconds} s, retention of at most {config.platformLimits.maxRetentionDays} days.</p>
          <label className="flex items-center gap-2 text-[13px] text-foreground"><input type="checkbox" checked={form.allowEmployeePause} onChange={(e) => setForm({ ...form, allowEmployeePause: e.target.checked })} /> Employees may pause tracking (managers see the pause)</label>
          {config.map.provider === 'GOOGLE_MAPS' && (
            <div className="space-y-2 rounded-lg border border-border p-3">
              <p className="text-[13px] text-foreground">Google Maps</p>
              <label className="flex items-center gap-2 text-[13px] text-foreground"><input type="checkbox" checked={form.googleMapsEnabled} onChange={(e) => setForm({ ...form, googleMapsEnabled: e.target.checked })} /> Use Google Maps in this workspace (map, place search, addresses)</label>
              <label className="flex items-center gap-2 text-[13px] text-foreground"><input type="checkbox" checked={form.estimatedRoutesEnabled} disabled={!form.googleMapsEnabled} onChange={(e) => setForm({ ...form, estimatedRoutesEnabled: e.target.checked })} /> Offer estimated road routes across gaps in history (labelled, never counted)</label>
              <p className="text-xs text-muted-foreground">Turning Google off stops every Google call for this workspace; the basic map is used instead. Each map load, search and route counts against the platform’s Google limits.</p>
            </div>
          )}
          <label className="flex items-center gap-2 text-[13px] text-foreground"><input type="checkbox" checked={form.heatmapEnabled} onChange={(e) => setForm({ ...form, heatmapEnabled: e.target.checked })} /> Allow heatmaps in reports</label>
          <label className="grid grid-cols-[1fr_200px] items-center gap-3">
            <span className="text-[13px] text-foreground">Who sees other people’s locations</span>
            <select value={form.managerVisibility} onChange={(e) => setForm({ ...form, managerVisibility: e.target.value as WorkspaceConfig['managerVisibility'] })} className={inputCls}>
              <option value="SCOPE">Managers, within their scope</option>
              <option value="ADMINS_ONLY">Workspace-wide viewers only</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[13px] text-foreground">Disclosure shown to employees <span className="text-xs text-muted-foreground">(version {config.config.disclosureVersion})</span></span>
            <textarea rows={7} value={form.disclosureText} onChange={(e) => setForm({ ...form, disclosureText: e.target.value })} className={cn(inputCls, 'w-full h-auto py-2 leading-5')} />
            <span className="text-xs text-muted-foreground">Changing the text creates a new version: recording stops for each person until they agree again.</span>
          </label>
          {error && <p className="text-xs text-destructive">{error}</p>}
          {notice && <p className="text-xs text-success">{notice}</p>}
          <Button loading={saving} onClick={() => saveConfig()}>Save settings</Button>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-medium text-foreground">Tracking policies</h2>
            <p className="text-xs text-muted-foreground">Who is recorded, and when. The highest priority policy wins; a member assignment beats a department, which beats a role.</p>
          </div>
          {!draft && <Button size="sm" onClick={() => setDraft(blankPolicy())}><Plus className="h-3.5 w-3.5" strokeWidth={1.5} /> New policy</Button>}
        </div>

        {draft && (
          <div className="rounded-xl border border-border bg-surface p-5 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 col-span-2"><span className="text-xs text-muted-foreground">Name</span><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
              <label className="space-y-1 col-span-2"><span className="text-xs text-muted-foreground">Description shown to employees</span><input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Record</span>
                <select value={draft.scheduleType} onChange={(e) => setDraft({ ...draft, scheduleType: e.target.value })} className={cn(inputCls, 'w-full')}>
                  {Object.entries(SCHEDULE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Priority</span><input type="number" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
            </div>
            {['WORKING_HOURS', 'CUSTOM'].includes(draft.scheduleType) ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1">
                  {DAY_SHORT.map((d, i) => (
                    <button key={d} type="button" aria-pressed={draft.days.includes(i)} onClick={() => setDraft({ ...draft, days: draft.days.includes(i) ? draft.days.filter((x) => x !== i) : [...draft.days, i].sort() })} className={cn('h-7 w-11 rounded-md text-xs border transition-colors', draft.days.includes(i) ? 'border-foreground/30 bg-surface-active text-foreground' : 'border-border text-muted-foreground')}>
                      {d}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1"><span className="text-xs text-muted-foreground">From</span><input type="time" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
                  <label className="space-y-1"><span className="text-xs text-muted-foreground">To</span><input type="time" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
                  <label className="space-y-1"><span className="text-xs text-muted-foreground">Time zone</span><input value={draft.timezone} placeholder="Workspace" onChange={(e) => setDraft({ ...draft, timezone: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
                </div>
                <p className="text-xs text-muted-foreground">An end before the start runs past midnight.</p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{draft.scheduleType === 'ATTENDANCE' ? 'Recorded between attendance check-in and check-out (at most 16 hours if a check-out is missed).' : 'Recorded between checking in and out of a location task.'}</p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Interval moving (s)</span><input type="number" placeholder={String(config.config.movingIntervalSeconds)} value={draft.movingIntervalSeconds} onChange={(e) => setDraft({ ...draft, movingIntervalSeconds: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
              <label className="space-y-1"><span className="text-xs text-muted-foreground">Interval still (s)</span><input type="number" placeholder={String(config.config.stationaryIntervalSeconds)} value={draft.stationaryIntervalSeconds} onChange={(e) => setDraft({ ...draft, stationaryIntervalSeconds: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
            </div>
            <div className="space-y-2">
              <span className="text-xs text-muted-foreground">Applies to</span>
              <div className="flex flex-wrap gap-1.5">
                {draft.assignments.map((a) => (
                  <button key={`${a.targetType}:${a.targetId}`} type="button" onClick={() => setDraft({ ...draft, assignments: draft.assignments.filter((x) => x !== a) })} className="h-7 px-2 rounded-md border border-border text-xs text-foreground hover:bg-surface-hover" title="Remove">
                    {a.targetType === 'MEMBER' ? '' : a.targetType === 'DEPARTMENT' ? 'Department · ' : 'Role · '}{nameOf(a)} ×
                  </button>
                ))}
                {draft.assignments.length === 0 && <span className="text-xs text-muted-foreground">Nobody yet</span>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <AddPicker label="Add member" options={members} onPick={(id) => setDraft({ ...draft, assignments: [...draft.assignments, { targetType: 'MEMBER', targetId: id }] })} />
                <AddPicker label="Add department" options={departments} onPick={(id) => setDraft({ ...draft, assignments: [...draft.assignments, { targetType: 'DEPARTMENT', targetId: id }] })} />
                <AddPicker label="Add role" options={roles} onPick={(id) => setDraft({ ...draft, assignments: [...draft.assignments, { targetType: 'ROLE', targetId: id }] })} />
              </div>
              <p className="text-xs text-muted-foreground">People also need the Can Be Tracked permission in their role.</p>
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <div className="flex gap-2">
              <Button loading={saving} disabled={draft.name.trim().length < 2} onClick={savePolicy}>Save policy</Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        )}

        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {policies.length === 0 && <li className="p-5 text-[13px] text-muted-foreground">No policies. Without a policy nobody is recorded.</li>}
          {policies.map((p) => (
            <li key={p.id} className="p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] text-foreground">{p.name}{!p.isActive ? ' · inactive' : ''}</p>
                <p className="text-xs text-muted-foreground">
                  {SCHEDULE_LABEL[p.scheduleType]}
                  {p.schedule?.windows.length ? ` · ${Array.from(new Set(p.schedule.windows.map((w) => DAY_SHORT[w.day]))).join(' ')} ${p.schedule.windows[0].start}–${p.schedule.windows[0].end}` : ''} · {p.assignments.length} assignments · priority {p.priority}
                </p>
              </div>
              <div className="flex gap-1 shrink-0">
                <Button variant="ghost" size="sm" onClick={() => setDraft(fromPolicy(p))}>Edit</Button>
                <Button variant="ghost" size="sm" onClick={async () => { try { await locationApi.updatePolicy(workspaceId, p.id, { isActive: !p.isActive, version: p.version }); await loadPolicies(); } catch (e: any) { setError(e?.detail || e?.message || 'Could not change the policy.'); } }}>
                  {p.isActive ? 'Deactivate' : 'Activate'}
                </Button>
                <Button variant="ghost" size="sm" onClick={async () => { try { await locationApi.updatePolicy(workspaceId, p.id, { archived: true, version: p.version }); await loadPolicies(); } catch (e: any) { setError(e?.detail || e?.message || 'Could not archive the policy.'); } }}>
                  Archive
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function AddPicker({ label, options, onPick }: { label: string; options: Array<{ id: string; name: string }>; onPick: (id: string) => void }) {
  return (
    <select value="" aria-label={label} onChange={(e) => e.target.value && onPick(e.target.value)} className={cn(inputCls, 'w-full')}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}
