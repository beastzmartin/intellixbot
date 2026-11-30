'use client';

import React, { useState } from 'react';
import { Calendar, Filter, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type {
  DashboardDateRangePreset,
  DashboardFilterOptionsResponse,
  DashboardOverviewQuery,
} from '@/lib/api/dashboards.api';
import { cn } from '@/lib/utils';

const DATE_PRESET_LABELS: Array<{ key: DashboardDateRangePreset; label: string }> = [
  { key: 'TODAY', label: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday' },
  { key: 'THIS_WEEK', label: 'This Week' },
  { key: 'LAST_WEEK', label: 'Last Week' },
  { key: 'THIS_MONTH', label: 'This Month' },
  { key: 'LAST_MONTH', label: 'Last Month' },
  { key: 'THIS_QUARTER', label: 'This Quarter' },
  { key: 'LAST_QUARTER', label: 'Last Quarter' },
  { key: 'THIS_YEAR', label: 'This Year' },
  { key: 'LAST_YEAR', label: 'Last Year' },
  { key: 'ALL', label: 'All Time' },
  { key: 'CUSTOM', label: 'Custom Range' },
];

export interface DashboardFilterBarProps {
  filters: DashboardOverviewQuery;
  options: DashboardFilterOptionsResponse | null;
  timezone?: string;
  onChange: (next: DashboardOverviewQuery) => void;
  onReset: () => void;
  onSaveWithLayout?: () => void;
  canSaveFilters?: boolean;
  isSavingFilters?: boolean;
}

export function DashboardFilterBar({
  filters,
  options,
  timezone = 'UTC',
  onChange,
  onReset,
  onSaveWithLayout,
  canSaveFilters = false,
  isSavingFilters = false,
}: DashboardFilterBarProps) {
  const [expanded, setExpanded] = useState(false);

  const supported = new Set(options?.supportedFilters || ['dateRange', 'projectId', 'departmentId', 'status', 'priority']);
  const opts = options?.options;

  const activePeriod = filters.period || 'THIS_MONTH';

  const activeChips: Array<{ key: keyof DashboardOverviewQuery; label: string; value: string }> = [];
  if (activePeriod !== 'THIS_MONTH') {
    const presetLbl = DATE_PRESET_LABELS.find((p) => p.key === activePeriod)?.label || activePeriod;
    activeChips.push({
      key: 'period',
      label: 'Period',
      value:
        activePeriod === 'CUSTOM' && filters.startDate && filters.endDate
          ? `${filters.startDate} → ${filters.endDate}`
          : presetLbl,
    });
  }
  if (filters.departmentId) {
    const dName = opts?.departments?.find((d) => d.id === filters.departmentId)?.name || filters.departmentId;
    activeChips.push({ key: 'departmentId', label: 'Department', value: dName });
  }
  if (filters.projectId) {
    const pName = opts?.projects?.find((p) => p.id === filters.projectId)?.name || filters.projectId;
    activeChips.push({ key: 'projectId', label: 'Project', value: pName });
  }
  if (filters.employeeId) {
    const eName = opts?.employees?.find((e) => e.id === filters.employeeId)?.name || filters.employeeId;
    activeChips.push({ key: 'employeeId', label: 'Member', value: eName });
  }
  if (filters.clientId) {
    const cName = opts?.clients?.find((c) => c.id === filters.clientId)?.name || filters.clientId;
    activeChips.push({ key: 'clientId', label: 'Client', value: cName });
  }
  if (filters.status) {
    activeChips.push({ key: 'status', label: 'Status', value: filters.status });
  }
  if (filters.priority) {
    activeChips.push({ key: 'priority', label: 'Priority', value: filters.priority });
  }
  if (filters.approvalStatus) {
    activeChips.push({ key: 'approvalStatus', label: 'Approval', value: filters.approvalStatus.replace(/_/g, ' ') });
  }
  if (filters.search) {
    activeChips.push({ key: 'search', label: 'Search', value: filters.search });
  }

  const clearSingle = (key: keyof DashboardOverviewQuery) => {
    const copy = { ...filters };
    if (key === 'period') {
      copy.period = 'THIS_MONTH';
      delete copy.startDate;
      delete copy.endDate;
    } else {
      delete copy[key];
    }
    onChange(copy);
  };

  return (
    <div
      className="rounded-2xl border border-border bg-card/80 p-3.5 space-y-3"
      role="region"
      aria-label="Global dashboard filters"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {/* Reporting Date Preset Select */}
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <select
              aria-label="Reporting date range preset"
              value={activePeriod}
              onChange={(e) => {
                const nextPeriod = e.target.value as DashboardDateRangePreset;
                onChange({
                  ...filters,
                  period: nextPeriod,
                  ...(nextPeriod !== 'CUSTOM' ? { startDate: undefined, endDate: undefined } : {}),
                });
              }}
              className="h-8 rounded-xl border border-border bg-background px-2.5 text-xs font-semibold text-foreground outline-none focus:ring-1 focus:ring-primary"
            >
              {DATE_PRESET_LABELS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {activePeriod === 'CUSTOM' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input
                type="date"
                aria-label="Custom start date"
                value={filters.startDate || ''}
                onChange={(e) => onChange({ ...filters, startDate: e.target.value || undefined })}
                className="h-8 rounded-xl border border-border bg-background px-2 text-xs text-foreground outline-none"
              />
              <span className="text-muted-foreground">to</span>
              <input
                type="date"
                aria-label="Custom end date"
                value={filters.endDate || ''}
                onChange={(e) => onChange({ ...filters, endDate: e.target.value || undefined })}
                className="h-8 rounded-xl border border-border bg-background px-2 text-xs text-foreground outline-none"
              />
            </div>
          )}

          {/* Quick Search Input */}
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.search || ''}
              onChange={(e) => onChange({ ...filters, search: e.target.value || undefined })}
              placeholder="Filter tasks or key..."
              aria-label="Search dashboard tasks"
              className="h-8 w-full rounded-xl border border-border bg-background pl-8 pr-7 text-xs text-foreground outline-none focus:ring-1 focus:ring-primary"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => clearSingle('search')}
                aria-label="Clear search filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Toggle Advanced Filters */}
          <Button
            size="sm"
            variant={expanded ? 'primary' : 'outline'}
            onClick={() => setExpanded((v) => !v)}
            className="h-8 gap-1.5 text-xs"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Filters</span>
            {activeChips.length > 0 && (
              <Badge variant="secondary" className="text-[10px] px-1 py-0 ml-0.5">
                {activeChips.length}
              </Badge>
            )}
          </Button>

          {activeChips.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onReset} className="h-8 gap-1 text-xs text-muted-foreground">
              <RotateCcw className="h-3 w-3" />
              Reset
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] text-muted-foreground">
          <span className="hidden md:inline">TZ: {timezone}</span>
          {canSaveFilters && onSaveWithLayout && (
            <Button
              size="sm"
              variant="outline"
              isLoading={isSavingFilters}
              onClick={onSaveWithLayout}
              className="h-8 text-xs"
            >
              Save Default Filters
            </Button>
          )}
        </div>
      </div>

      {/* Expandable Organizational & Work Filters */}
      {expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2.5 border-t border-border/60 text-xs">
          {supported.has('departmentId') && opts && opts.departments.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Department
              </label>
              <select
                value={filters.departmentId || ''}
                onChange={(e) => onChange({ ...filters, departmentId: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Authorized</option>
                {opts.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {supported.has('projectId') && opts && opts.projects.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Project
              </label>
              <select
                value={filters.projectId || ''}
                onChange={(e) => onChange({ ...filters, projectId: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Projects</option>
                {opts.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {opts && opts.employees.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Team Member
              </label>
              <select
                value={filters.employeeId || ''}
                onChange={(e) => onChange({ ...filters, employeeId: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Members</option>
                {opts.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {opts && opts.clients.length > 0 && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Client
              </label>
              <select
                value={filters.clientId || ''}
                onChange={(e) => onChange({ ...filters, clientId: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Clients</option>
                {opts.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {supported.has('status') && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Task Status
              </label>
              <select
                value={filters.status || ''}
                onChange={(e) => onChange({ ...filters, status: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Statuses</option>
                <option value="NOT_STARTED">Not Started</option>
                <option value="ACTIVE">In Progress</option>
                <option value="DONE">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          )}

          {supported.has('priority') && (
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground mb-1">
                Priority
              </label>
              <select
                value={filters.priority || ''}
                onChange={(e) => onChange({ ...filters, priority: e.target.value || undefined })}
                className="h-8 w-full rounded-xl border border-border bg-background px-2 text-xs text-foreground"
              >
                <option value="">All Priorities</option>
                <option value="URGENT">Urgent</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
                <option value="NONE">None</option>
              </select>
            </div>
          )}
        </div>
      )}

      {/* Active Filter Indicator Chips */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
          <span className="inline-flex items-center gap-1 text-muted-foreground mr-1">
            <Filter className="h-3 w-3" /> Active:
          </span>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => clearSingle(chip.key)}
              className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2 py-0.5 font-semibold text-primary hover:bg-primary/15 cursor-pointer"
              title={`Clear ${chip.label} filter`}
            >
              <span>
                {chip.label}: {chip.value}
              </span>
              <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
