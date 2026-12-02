'use client';

import React, { useState } from 'react';
import { Calendar, Filter, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type {
  DashboardDateRangePreset,
  DashboardFilterOptionsResponse,
  DashboardOverviewQuery,
} from '@/lib/api/dashboards.api';

const DATE_PRESET_LABELS: Array<{ key: DashboardDateRangePreset; label: string }> = [
  { key: 'TODAY', label: 'Today' },
  { key: 'YESTERDAY', label: 'Yesterday' },
  { key: 'THIS_WEEK', label: 'This week' },
  { key: 'LAST_WEEK', label: 'Last week' },
  { key: 'THIS_MONTH', label: 'This month' },
  { key: 'LAST_MONTH', label: 'Last month' },
  { key: 'THIS_QUARTER', label: 'This quarter' },
  { key: 'LAST_QUARTER', label: 'Last quarter' },
  { key: 'THIS_YEAR', label: 'This year' },
  { key: 'LAST_YEAR', label: 'Last year' },
  { key: 'ALL', label: 'All time' },
  { key: 'CUSTOM', label: 'Custom range' },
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
          ? `${filters.startDate} to ${filters.endDate}`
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
      className="rounded-xl border border-border bg-surface px-3.5 py-2.5 shadow-card space-y-2.5"
      role="region"
      aria-label="Global dashboard filters"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-muted-foreground shrink-0" strokeWidth={1.5} aria-hidden />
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
              className="h-8 rounded-lg border border-border bg-input px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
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
                className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
              <span className="text-muted-foreground">to</span>
              <input
                type="date"
                aria-label="Custom end date"
                value={filters.endDate || ''}
                onChange={(e) => onChange({ ...filters, endDate: e.target.value || undefined })}
                className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
          )}

          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search
              className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2"
              strokeWidth={1.5}
              aria-hidden
            />
            <input
              type="text"
              value={filters.search || ''}
              onChange={(e) => onChange({ ...filters, search: e.target.value || undefined })}
              placeholder="Filter tasks"
              aria-label="Filter dashboard tasks"
              className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => clearSingle('search')}
                aria-label="Clear search filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <Button
            size="sm"
            variant={expanded ? 'secondary' : 'outline'}
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="h-8 gap-1.5 text-xs"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Filters</span>
            {activeChips.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {activeChips.length}
              </span>
            )}
          </Button>

          {activeChips.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={onReset}
              className="h-8 gap-1 text-xs text-muted-foreground"
            >
              <RotateCcw className="h-3 w-3" strokeWidth={1.5} />
              Reset
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0 text-xs text-muted-foreground">
          <span className="hidden md:inline font-mono text-[11px]">{timezone}</span>
          {canSaveFilters && onSaveWithLayout && (
            <Button
              size="sm"
              variant="outline"
              isLoading={isSavingFilters}
              onClick={onSaveWithLayout}
              className="h-8 text-xs"
            >
              Save default filters
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2.5 border-t border-border text-xs">
          {supported.has('departmentId') && opts && opts.departments.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Department
              </label>
              <select
                value={filters.departmentId || ''}
                onChange={(e) => onChange({ ...filters, departmentId: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All departments</option>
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
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Project
              </label>
              <select
                value={filters.projectId || ''}
                onChange={(e) => onChange({ ...filters, projectId: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All projects</option>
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
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Member
              </label>
              <select
                value={filters.employeeId || ''}
                onChange={(e) => onChange({ ...filters, employeeId: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All members</option>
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
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Client
              </label>
              <select
                value={filters.clientId || ''}
                onChange={(e) => onChange({ ...filters, clientId: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All clients</option>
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
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Status
              </label>
              <select
                value={filters.status || ''}
                onChange={(e) => onChange({ ...filters, status: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All statuses</option>
                <option value="NOT_STARTED">Not started</option>
                <option value="ACTIVE">In progress</option>
                <option value="DONE">Completed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>
          )}

          {supported.has('priority') && (
            <div>
              <label className="block text-xs font-medium text-muted-foreground mb-1">
                Priority
              </label>
              <select
                value={filters.priority || ''}
                onChange={(e) => onChange({ ...filters, priority: e.target.value || undefined })}
                className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">All priorities</option>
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

      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
          <span className="inline-flex items-center gap-1 text-muted-foreground mr-1">
            <Filter className="h-3 w-3" strokeWidth={1.5} aria-hidden />
            Active:
          </span>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => clearSingle(chip.key)}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground hover:bg-surface-active cursor-pointer transition-colors"
              title={`Clear ${chip.label} filter`}
            >
              <span>
                {chip.label}: {chip.value}
              </span>
              <X className="h-3 w-3 text-muted-foreground" strokeWidth={1.5} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
