'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Calendar, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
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
  allowApprovalFilter?: boolean;
}

export function DashboardFilterBar({
  filters,
  options,
  onChange,
  onReset,
  onSaveWithLayout,
  canSaveFilters = false,
  isSavingFilters = false,
  allowApprovalFilter = false,
}: DashboardFilterBarProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [popoverOpen]);

  const supported = new Set(
    options?.supportedFilters || ['dateRange', 'projectId', 'departmentId', 'status', 'priority'],
  );
  const opts = options?.options;
  const activePeriod = filters.period || 'THIS_MONTH';
  const showDateRange = !options?.supportedFilters || supported.has('dateRange');

  const showDept = supported.has('departmentId') && Boolean(opts?.departments?.length);
  const showProj = supported.has('projectId') && Boolean(opts?.projects?.length);
  const showMember =
    (supported.has('employeeId') || !options?.supportedFilters || supported.has('status')) &&
    Boolean(opts?.employees?.length);
  const showClient =
    (supported.has('clientId') || !options?.supportedFilters || supported.has('status')) &&
    Boolean(opts?.clients?.length);
  const showStatus = supported.has('status');
  const showPriority = supported.has('priority');
  const showApproval =
    (supported.has('approvalStatus') || (allowApprovalFilter && supported.has('status'))) &&
    Boolean(opts?.approvalStatuses?.length);

  const hasPopoverControls =
    showDept || showProj || showMember || showClient || showStatus || showPriority || showApproval;

  const activeChips: Array<{ key: keyof DashboardOverviewQuery; label: string; value: string }> = [];
  if (showDateRange && activePeriod !== 'THIS_MONTH') {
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
    activeChips.push({ key: 'status', label: 'Status', value: filters.status.replace(/_/g, ' ') });
  }
  if (filters.priority) {
    activeChips.push({ key: 'priority', label: 'Priority', value: filters.priority });
  }
  if (filters.approvalStatus) {
    activeChips.push({
      key: 'approvalStatus',
      label: 'Approval',
      value: filters.approvalStatus.replace(/_/g, ' '),
    });
  }
  if (filters.search) {
    activeChips.push({ key: 'search', label: 'Search', value: filters.search });
  }

  const popoverChipCount = activeChips.filter((c) => c.key !== 'period' && c.key !== 'search').length;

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
    <div className="flex flex-col gap-2" role="region" aria-label="Global dashboard filters">
      <div className="flex flex-wrap items-center gap-2">
        {showDateRange && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 h-8">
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
              className="h-7 bg-transparent pr-1 text-xs font-medium text-foreground focus:outline-none cursor-pointer"
            >
              {DATE_PRESET_LABELS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {showDateRange && activePeriod === 'CUSTOM' && (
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

        <label className="relative min-w-[160px] flex-1 sm:max-w-xs">
          <span className="sr-only">Filter dashboard</span>
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.5}
            aria-hidden
          />
          <input
            type="search"
            data-page-search
            title="Filter dashboard... (/)"
            value={filters.search || ''}
            onChange={(e) => onChange({ ...filters, search: e.target.value || undefined })}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filters.search) {
                e.stopPropagation();
                clearSingle('search');
              }
            }}
            placeholder="Filter dashboard..."
            aria-label="Filter dashboard"
            className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-7 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {filters.search && (
            <button
              type="button"
              onClick={() => clearSingle('search')}
              aria-label="Clear search filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" strokeWidth={1.75} />
            </button>
          )}
        </label>

        {hasPopoverControls && (
          <div ref={popoverRef} className="relative">
            <button
              type="button"
              onClick={() => setPopoverOpen((v) => !v)}
              aria-expanded={popoverOpen}
              aria-haspopup="dialog"
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer',
                popoverOpen || popoverChipCount > 0
                  ? 'border-primary/40 bg-primary/5 text-primary-ink'
                  : 'border-border bg-surface text-foreground hover:bg-surface-hover',
              )}
            >
              <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Filters</span>
              {popoverChipCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold tabular-nums text-primary-foreground">
                  {popoverChipCount}
                </span>
              )}
            </button>

            {popoverOpen && (
              <div
                role="dialog"
                aria-label="Dashboard filter options"
                className="animate-menu-in absolute left-0 top-full z-40 mt-1.5 w-[min(92vw,520px)] rounded-xl border border-border bg-surface-elevated p-3.5 shadow-popover space-y-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                  <span className="font-semibold text-foreground">Filter scope</span>
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    aria-label="Close filters"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {showDept && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Department
                      </label>
                      <select
                        value={filters.departmentId || ''}
                        onChange={(e) => onChange({ ...filters, departmentId: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All departments</option>
                        {opts!.departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {showProj && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Project
                      </label>
                      <select
                        value={filters.projectId || ''}
                        onChange={(e) => onChange({ ...filters, projectId: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All projects</option>
                        {opts!.projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {showMember && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Member
                      </label>
                      <select
                        value={filters.employeeId || ''}
                        onChange={(e) => onChange({ ...filters, employeeId: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All members</option>
                        {opts!.employees.map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {showClient && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Client
                      </label>
                      <select
                        value={filters.clientId || ''}
                        onChange={(e) => onChange({ ...filters, clientId: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All clients</option>
                        {opts!.clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {showStatus && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Status
                      </label>
                      <select
                        value={filters.status || ''}
                        onChange={(e) => onChange({ ...filters, status: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All statuses</option>
                        <option value="NOT_STARTED">Not started</option>
                        <option value="ACTIVE">In progress</option>
                        <option value="DONE">Completed</option>
                        <option value="CANCELLED">Cancelled</option>
                      </select>
                    </div>
                  )}

                  {showPriority && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Priority
                      </label>
                      <select
                        value={filters.priority || ''}
                        onChange={(e) => onChange({ ...filters, priority: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All priorities</option>
                        {(opts?.priorities?.length ? opts.priorities : ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE']).map(
                          (pr) => (
                            <option key={pr} value={pr}>
                              {pr.charAt(0) + pr.slice(1).toLowerCase()}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                  )}

                  {showApproval && (
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Approval
                      </label>
                      <select
                        value={filters.approvalStatus || ''}
                        onChange={(e) => onChange({ ...filters, approvalStatus: e.target.value || undefined })}
                        className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                      >
                        <option value="">All approval states</option>
                        {opts!.approvalStatuses.map((ap) => (
                          <option key={ap} value={ap}>
                            {ap.charAt(0) + ap.slice(1).toLowerCase().replace(/_/g, ' ')}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onReset();
                      setPopoverOpen(false);
                    }}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    Reset all
                  </button>
                  <Button size="sm" variant="primary" onClick={() => setPopoverOpen(false)} className="h-7 px-3 text-xs">
                    Done
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2 shrink-0">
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

      {activeChips.length > 0 && (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label="Active dashboard filters">
          {activeChips.map((chip) => (
            <li key={chip.key}>
              <span className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-surface pl-2.5 pr-1 text-xs text-foreground">
                <span>
                  {chip.label}: {chip.value}
                </span>
                <button
                  type="button"
                  onClick={() => clearSingle(chip.key)}
                  aria-label={`Remove ${chip.label} filter`}
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-hover hover:text-foreground cursor-pointer"
                >
                  <X className="h-3 w-3" strokeWidth={1.75} />
                </button>
              </span>
            </li>
          ))}
          {activeChips.length > 1 && (
            <li>
              <button
                type="button"
                onClick={onReset}
                className="h-6 rounded-full px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Clear all
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
