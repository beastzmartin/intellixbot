'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { Dialog } from '@/components/ui/Dialog';

export default function HrmsHolidaysPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [calendars, setCalendars] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [calModalOpen, setCalModalOpen] = useState(false);
  const [holidayTargetCal, setHolidayTargetCal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [calForm, setCalForm] = useState({
    name: '',
    year: new Date().getUTCFullYear(),
    scopeType: 'WORKSPACE',
    workLocation: '',
    timezone: 'UTC',
    isDefault: false,
  });

  const [holidayForm, setHolidayForm] = useState({
    name: '',
    date: new Date().toISOString().slice(0, 10),
    holidayType: 'PUBLIC',
    isOptional: false,
  });

  const canManage = hasPermission('hrms.shifts.manage') || hasPermission('hrms.leave.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const list = await hrmsApi.listHolidayCalendars(activeWorkspaceId);
      setCalendars(list);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveCal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    await hrmsApi.saveHolidayCalendar(activeWorkspaceId, calForm);
    setCalModalOpen(false);
    setNotice('Holiday calendar created.');
    await load();
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !holidayTargetCal) return;
    await hrmsApi.addHoliday(activeWorkspaceId, holidayTargetCal, holidayForm);
    setHolidayTargetCal(null);
    setNotice('Holiday added to calendar.');
    await load();
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Holiday calendars"
        subtitle="Manage branch, location, department, and employee-group holiday schedules and weekly offs"
        actions={
          canManage ? (
            <button
              type="button"
              onClick={() => setCalModalOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              <span>New calendar</span>
            </button>
          ) : null
        }
      />

      <HrmsAccessBanner state={subState} />

      {notice && (
        <div role="status" className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-foreground">
          {notice}
        </div>
      )}

      {!loading && calendars.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center">
          <CalendarDays className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">No holiday calendars configured yet</p>
          <p className="mt-1 text-xs text-muted-foreground">Create a workspace, branch, or location holiday calendar for leave and shift calculations.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {calendars.map((cal) => (
            <section key={cal.id} className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-medium text-foreground">{cal.name} ({cal.year})</h2>
                  <p className="text-xs text-muted-foreground">
                    Scope: {cal.scopeType}
                    {cal.branch?.name ? ` · ${cal.branch.name}` : cal.workLocation ? ` · ${cal.workLocation}` : ''} · TZ {cal.timezone}
                  </p>
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => setHolidayTargetCal(cal.id)}
                    className="h-8 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    Add holiday
                  </button>
                )}
              </div>

              <ul className="mt-4 divide-y divide-border text-xs">
                {(cal.holidays || []).length === 0 ? (
                  <li className="py-3 text-muted-foreground">No holidays added yet.</li>
                ) : (
                  cal.holidays.map((h: any) => (
                    <li key={h.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-medium text-foreground">{h.name}</span>
                        <span className="ml-2 text-muted-foreground">{h.isOptional ? 'Optional' : h.holidayType}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-muted-foreground tabular-nums">{new Date(h.date).toISOString().slice(0, 10)}</span>
                        {canManage && (
                          <button
                            type="button"
                            aria-label={`Remove ${h.name}`}
                            onClick={() => void hrmsApi.deleteHoliday(activeWorkspaceId!, h.id).then(load)}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </li>
                  ))
                )}
              </ul>
            </section>
          ))}
        </div>
      )}

      <Dialog open={calModalOpen} onClose={() => setCalModalOpen(false)} title="Create holiday calendar">
        <form onSubmit={handleSaveCal} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="hc-name" className="text-xs font-medium">Calendar name</label>
            <input id="hc-name" required value={calForm.name} onChange={(e) => setCalForm((f) => ({ ...f, name: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="hc-yr" className="text-xs font-medium">Year</label>
              <input id="hc-yr" type="number" required value={calForm.year} onChange={(e) => setCalForm((f) => ({ ...f, year: Number(e.target.value) }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="hc-sc" className="text-xs font-medium">Scope</label>
              <select id="hc-sc" value={calForm.scopeType} onChange={(e) => setCalForm((f) => ({ ...f, scopeType: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="WORKSPACE">Workspace default</option>
                <option value="BRANCH">Branch</option>
                <option value="LOCATION">Location</option>
                <option value="DEPARTMENT">Department</option>
                <option value="CATEGORY">Employee category</option>
              </select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="hc-tz" className="text-xs font-medium">IANA timezone</label>
            <input id="hc-tz" value={calForm.timezone} onChange={(e) => setCalForm((f) => ({ ...f, timezone: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCalModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save calendar</button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(holidayTargetCal)} onClose={() => setHolidayTargetCal(null)} title="Add holiday date">
        <form onSubmit={handleAddHoliday} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="hl-name" className="text-xs font-medium">Holiday name</label>
            <input id="hl-name" required value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="hl-date" className="text-xs font-medium">Date</label>
            <input id="hl-date" type="date" required value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setHolidayTargetCal(null)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Save holiday</button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
