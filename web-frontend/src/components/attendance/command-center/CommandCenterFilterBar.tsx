'use client';

import React, { useState } from 'react';
import {
  Calendar,
  Download,
  Filter,
  LayoutGrid,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  AttendanceCommandCapabilities,
  AttendanceCommandCenterFilterOptionsResponse,
  AttendanceCommandCenterQuery,
} from '@/lib/api/hr.api';

interface Props {
  filters: AttendanceCommandCenterQuery;
  options: AttendanceCommandCenterFilterOptionsResponse | null;
  capabilities?: AttendanceCommandCapabilities | null;
  refreshing?: boolean;
  realtimeConnected?: boolean;
  lastSyncedAt?: string | null;
  exporting?: boolean;
  onChange: (next: AttendanceCommandCenterQuery) => void;
  onReset: () => void;
  onRefresh: () => void;
  onExportCsv?: () => void;
  onOpenCustomizer?: () => void;
}

const PRESET_LABELS: Record<string, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  LAST_7_DAYS: 'Last 7 days',
  THIS_WEEK: 'This week',
  LAST_WEEK: 'Last week',
  THIS_MONTH: 'This month',
  LAST_MONTH: 'Last month',
  THIS_QUARTER: 'This quarter',
  THIS_YEAR: 'This year',
  LAST_30_DAYS: 'Last 30 days',
  CUSTOM: 'Custom range',
};

export function CommandCenterFilterBar({
  filters,
  options,
  capabilities,
  refreshing,
  realtimeConnected,
  lastSyncedAt,
  exporting,
  onChange,
  onReset,
  onRefresh,
  onExportCsv,
  onOpenCustomizer,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const canFilterOrg = Boolean(capabilities?.canViewTeamOrOrgMetrics);

  const activeChips: Array<{ key: keyof AttendanceCommandCenterQuery; label: string }> = [];
  if (filters.departmentId) {
    const d = options?.departments.find((x) => x.id === filters.departmentId);
    activeChips.push({ key: 'departmentId', label: `Department: ${d?.name || filters.departmentId}` });
  }
  if (filters.branchId) {
    const b = options?.branches.find((x) => x.id === filters.branchId);
    activeChips.push({ key: 'branchId', label: `Branch: ${b?.name || filters.branchId}` });
  }
  if (filters.teamId) {
    const t = options?.teams.find((x) => x.id === filters.teamId);
    activeChips.push({ key: 'teamId', label: `Team: ${t?.name || filters.teamId}` });
  }
  if (filters.employeeId) {
    const e = options?.employees.find((x) => x.id === filters.employeeId);
    activeChips.push({ key: 'employeeId', label: `Employee: ${e?.fullName || filters.employeeId}` });
  }
  if (filters.managerId) {
    const m = options?.managers.find((x) => x.id === filters.managerId);
    activeChips.push({ key: 'managerId', label: `Manager: ${m?.name || filters.managerId}` });
  }
  if (filters.shiftId) {
    const s = options?.shifts.find((x) => x.id === filters.shiftId);
    activeChips.push({ key: 'shiftId', label: `Shift: ${s?.name || filters.shiftId}` });
  }
  if (filters.policyId) {
    const p = options?.policies.find((x) => x.id === filters.policyId);
    activeChips.push({ key: 'policyId', label: `Policy: ${p?.name || filters.policyId}` });
  }
  if (filters.workMode && filters.workMode !== 'ALL') {
    activeChips.push({ key: 'workMode', label: `Mode: ${filters.workMode}` });
  }
  if (filters.status && filters.status !== 'ALL') {
    activeChips.push({ key: 'status', label: `Status: ${filters.status}` });
  }
  if (filters.liveStatus && filters.liveStatus !== 'ALL') {
    activeChips.push({ key: 'liveStatus', label: `Live: ${filters.liveStatus}` });
  }
  if (filters.verificationMethod && filters.verificationMethod !== 'ALL') {
    activeChips.push({ key: 'verificationMethod', label: `Method: ${filters.verificationMethod}` });
  }
  if (filters.verificationStatus && filters.verificationStatus !== 'ALL') {
    activeChips.push({ key: 'verificationStatus', label: `Verification: ${filters.verificationStatus}` });
  }
  if (filters.employmentType && filters.employmentType !== 'ALL') {
    activeChips.push({ key: 'employmentType', label: `Employment: ${filters.employmentType}` });
  }
  if (filters.search) {
    activeChips.push({ key: 'search', label: `Search: "${filters.search}"` });
  }

  const update = (patch: Partial<AttendanceCommandCenterQuery>) => {
    onChange({ ...filters, ...patch, page: 1 });
  };

  return (
    <section
      aria-label="Attendance command center filters"
      className="bg-surface border border-border rounded-xl p-3.5 shadow-xs space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-1.5 bg-background border border-border rounded-lg px-2.5 h-8">
            <Calendar className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
            <label htmlFor="att-cc-period" className="sr-only">Date range preset</label>
            <select
              id="att-cc-period"
              value={filters.period || 'TODAY'}
              onChange={(e) => update({ period: e.target.value, date: undefined })}
              className="bg-transparent text-xs font-medium text-foreground focus:outline-none cursor-pointer"
            >
              {(options?.datePresets || Object.keys(PRESET_LABELS)).map((p) => (
                <option key={p} value={p} className="bg-surface text-foreground">
                  {PRESET_LABELS[p] || p}
                </option>
              ))}
            </select>
          </div>

          {(filters.period === 'CUSTOM' || filters.startDate || filters.endDate) && (
            <div className="flex items-center gap-1.5">
              <label htmlFor="att-cc-start" className="sr-only">Start date</label>
              <input
                id="att-cc-start"
                type="date"
                value={filters.startDate || ''}
                onChange={(e) => update({ period: 'CUSTOM', startDate: e.target.value || undefined })}
                className="h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground tabular-nums"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <label htmlFor="att-cc-end" className="sr-only">End date</label>
              <input
                id="att-cc-end"
                type="date"
                value={filters.endDate || ''}
                onChange={(e) => update({ period: 'CUSTOM', endDate: e.target.value || undefined })}
                className="h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground tabular-nums"
              />
            </div>
          )}

          {canFilterOrg && (
            <div className="relative min-w-[200px] sm:w-64">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <label htmlFor="att-cc-search" className="sr-only">Search employee</label>
              <input
                id="att-cc-search"
                type="search"
                value={filters.search || ''}
                placeholder="Search employee name or code..."
                onChange={(e) => update({ search: e.target.value || undefined })}
                className="w-full h-8 pl-8 pr-2.5 text-xs bg-background border border-border rounded-lg text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          )}

          <Button
            type="button"
            variant={expanded ? 'secondary' : 'outline'}
            size="sm"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Filters
            {activeChips.length > 0 && (
              <span className="ml-0.5 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] tabular-nums">
                {activeChips.length}
              </span>
            )}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground px-2 py-1 rounded-md bg-muted/60 border border-border">
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${
                realtimeConnected ? 'bg-success' : 'bg-warning'
              }`}
              aria-hidden="true"
            />
            <span>{realtimeConnected ? 'Live synced' : 'Auto-refresh'}</span>
            {lastSyncedAt && (
              <span className="tabular-nums text-muted-foreground/80">
                · {new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            loading={refreshing}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>

          {capabilities?.canExportAttendance && onExportCsv && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onExportCsv}
              loading={exporting}
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </Button>
          )}

          {capabilities?.canCustomizeDashboard && onOpenCustomizer && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onOpenCustomizer}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Customize
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 pt-2.5 border-t border-border">
          {canFilterOrg && (
            <>
              <div>
                <label htmlFor="f-dept" className="block text-[11px] text-muted-foreground mb-1">Department</label>
                <select
                  id="f-dept"
                  value={filters.departmentId || ''}
                  onChange={(e) => update({ departmentId: e.target.value || undefined })}
                  className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
                >
                  <option value="">All departments</option>
                  {(options?.departments || []).map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="f-branch" className="block text-[11px] text-muted-foreground mb-1">Branch</label>
                <select
                  id="f-branch"
                  value={filters.branchId || ''}
                  onChange={(e) => update({ branchId: e.target.value || undefined })}
                  className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
                >
                  <option value="">All branches</option>
                  {(options?.branches || []).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="f-team" className="block text-[11px] text-muted-foreground mb-1">Team</label>
                <select
                  id="f-team"
                  value={filters.teamId || ''}
                  onChange={(e) => update({ teamId: e.target.value || undefined })}
                  className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
                >
                  <option value="">All teams</option>
                  {(options?.teams || []).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="f-emp" className="block text-[11px] text-muted-foreground mb-1">Employee</label>
                <select
                  id="f-emp"
                  value={filters.employeeId || ''}
                  onChange={(e) => update({ employeeId: e.target.value || undefined })}
                  className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
                >
                  <option value="">All employees</option>
                  {(options?.employees || []).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} {e.employeeCode ? `(${e.employeeCode})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="f-mgr" className="block text-[11px] text-muted-foreground mb-1">Reporting manager</label>
                <select
                  id="f-mgr"
                  value={filters.managerId || ''}
                  onChange={(e) => update({ managerId: e.target.value || undefined })}
                  className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
                >
                  <option value="">All managers</option>
                  {(options?.managers || []).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
              </div>
            </>
          )}

          <div>
            <label htmlFor="f-shift" className="block text-[11px] text-muted-foreground mb-1">Shift</label>
            <select
              id="f-shift"
              value={filters.shiftId || ''}
              onChange={(e) => update({ shiftId: e.target.value || undefined })}
              className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
            >
              <option value="">All shifts</option>
              {(options?.shifts || []).map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="f-policy" className="block text-[11px] text-muted-foreground mb-1">Policy profile</label>
            <select
              id="f-policy"
              value={filters.policyId || ''}
              onChange={(e) => update({ policyId: e.target.value || undefined })}
              className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
            >
              <option value="">All policies</option>
              {(options?.policies || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="f-mode" className="block text-[11px] text-muted-foreground mb-1">Work mode</label>
            <select
              id="f-mode"
              value={filters.workMode || ''}
              onChange={(e) => update({ workMode: e.target.value || undefined })}
              className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
            >
              <option value="">All modes</option>
              {(options?.workModes || ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD', 'ON_DUTY']).map((w) => (
                <option key={w} value={w}>{w.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="f-vmethod" className="block text-[11px] text-muted-foreground mb-1">Capture method</label>
            <select
              id="f-vmethod"
              value={filters.verificationMethod || ''}
              onChange={(e) => update({ verificationMethod: e.target.value || undefined })}
              className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
            >
              <option value="">All methods</option>
              {(options?.verificationMethods || ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'BIOMETRIC_WEBHOOK', 'OFFLINE_SYNC', 'MANUAL']).map((m) => (
                <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="f-vstatus" className="block text-[11px] text-muted-foreground mb-1">Verification outcome</label>
            <select
              id="f-vstatus"
              value={filters.verificationStatus || ''}
              onChange={(e) => update({ verificationStatus: e.target.value || undefined })}
              className="w-full h-8 px-2 text-xs bg-background border border-border rounded-lg text-foreground"
            >
              <option value="">All outcomes</option>
              {(options?.verificationStatuses || ['VERIFIED', 'REVIEW_REQUIRED', 'FLAGGED', 'FAILED', 'PENDING', 'BYPASSED', 'NONE']).map((v) => (
                <option key={v} value={v}>{v.replace(/_/g, ' ')}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <Filter className="w-3 h-3 text-muted-foreground mr-0.5" />
          {activeChips.map((chip) => (
            <Badge key={chip.key} variant="secondary" className="gap-1 pr-1 py-0.5">
              <span>{chip.label}</span>
              <button
                type="button"
                aria-label={`Remove ${chip.label}`}
                onClick={() => update({ [chip.key]: undefined })}
                className="p-0.5 rounded hover:bg-surface-hover"
              >
                <X className="w-3 h-3" />
              </button>
            </Badge>
          ))}
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground ml-1"
          >
            <RotateCcw className="w-3 h-3" />
            Reset all
          </button>
        </div>
      )}
    </section>
  );
}
