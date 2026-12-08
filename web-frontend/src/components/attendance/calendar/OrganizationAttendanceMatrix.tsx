'use client';

import React from 'react';
import { Lock, ShieldAlert, ChevronLeft, ChevronRight } from 'lucide-react';
import { AttendanceCalendarMatrixResponse, CalendarDisplayMode } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { formatMinutesShort, getCellDisplaySummary, getStatusMeta } from './calendarStatusConfig';

interface Props {
  data: AttendanceCalendarMatrixResponse | null;
  loading: boolean;
  displayMode: CalendarDisplayMode;
  density: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';
  selectedCellKeys: Set<string>;
  selectedEmployeeIds: Set<string>;
  onToggleCell: (employeeId: string, dateKey: string, shiftKey: boolean) => void;
  onToggleEmployeeRow: (employeeId: string) => void;
  onSelectVisibleAll: () => void;
  onClearSelection: () => void;
  onInspectCell: (employeeId: string, dateKey: string) => void;
  onPageChange: (page: number) => void;
}

export function OrganizationAttendanceMatrix({
  data,
  loading,
  displayMode,
  density,
  selectedCellKeys,
  selectedEmployeeIds,
  onToggleCell,
  onToggleEmployeeRow,
  onSelectVisibleAll,
  onClearSelection,
  onInspectCell,
  onPageChange,
}: Props) {
  if (loading && !data) {
    return <div className="h-80 rounded-xl border border-border bg-surface animate-pulse" />;
  }

  if (!data || data.rows.length === 0) {
    return (
      <div className="p-8 rounded-xl border border-dashed border-border text-center text-xs text-muted-foreground">
        No employees match the active attendance matrix filters.
      </div>
    );
  }

  const colW =
    density === 'COMPACT' ? 'min-w-[44px]' : density === 'COMFORTABLE' ? 'min-w-[78px]' : 'min-w-[56px]';
  const cellPad =
    density === 'COMPACT' ? 'px-1 py-1' : density === 'COMFORTABLE' ? 'px-2 py-2' : 'px-1.5 py-1.5';

  const dateKeys = data.range.dateKeys;
  const colTotalByDate = new Map(data.columnTotals.map((t) => [t.dateKey, t]));
  let lastGroupLabel: string | null = null;

  return (
    <div className="space-y-3">
      {/* Visible Selection Quick Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
        <div className="text-muted-foreground tabular-nums">
          Showing {data.rows.length} of {data.pagination.total} scoped employees · Full month summaries calculated across all{' '}
          {dateKeys.length} day(s)
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSelectVisibleAll}
            className="text-primary hover:underline font-medium"
          >
            Select visible ({data.rows.length})
          </button>
          {(selectedEmployeeIds.size > 0 || selectedCellKeys.size > 0) && (
            <button
              type="button"
              onClick={onClearSelection}
              className="text-muted-foreground hover:text-foreground hover:underline"
            >
              Clear selection ({selectedEmployeeIds.size} emp · {selectedCellKeys.size} cells)
            </button>
          )}
        </div>
      </div>

      {/* Sticky Header + Sticky Left Identity Column Register Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Organization attendance matrix"
        className="rounded-xl border border-border bg-surface overflow-auto max-h-[68vh] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary print:max-h-none print:overflow-visible"
      >
        <table className="border-separate border-spacing-0 w-max min-w-full text-[11px]">
          <thead className="sticky top-0 z-20 bg-muted/95 backdrop-blur-sm">
            <tr>
              <th
                scope="col"
                className="sticky left-0 top-0 z-30 bg-muted px-3 py-2 text-left font-semibold text-foreground border-b border-r border-border min-w-[230px]"
              >
                Employee
              </th>
              {dateKeys.map((dk) => {
                const dayNum = dk.slice(8, 10);
                const dow = new Date(`${dk}T00:00:00Z`).toLocaleDateString('en-US', {
                  weekday: 'narrow',
                  timeZone: 'UTC',
                });
                const isTodayCol = dk === data.range.todayKey;
                return (
                  <th
                    key={dk}
                    scope="col"
                    className={`border-b border-r border-border/70 text-center font-medium ${colW} py-1.5 ${isTodayCol ? 'bg-primary/15 text-primary' : 'text-muted-foreground'}`}
                  >
                    <div className="text-[10px]">{dow}</div>
                    <div className="tabular-nums font-semibold text-foreground">{dayNum}</div>
                  </th>
                );
              })}
              <th scope="col" className="border-b border-r border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                Pres
              </th>
              <th scope="col" className="border-b border-r border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                Abs
              </th>
              <th scope="col" className="border-b border-r border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                LV
              </th>
              <th scope="col" className="border-b border-r border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                Worked
              </th>
              <th scope="col" className="border-b border-r border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                Payable
              </th>
              <th scope="col" className="border-b border-border px-2 py-1.5 text-right font-semibold text-foreground bg-muted">
                Exc
              </th>
            </tr>
          </thead>

          <tbody>
            {data.rows.map((row) => {
              const showGroupHeader = Boolean(row.groupLabel && row.groupLabel !== lastGroupLabel);
              if (row.groupLabel) lastGroupLabel = row.groupLabel;
              const isRowSelected = selectedEmployeeIds.has(row.employee.id);

              return (
                <React.Fragment key={row.employee.id}>
                  {showGroupHeader && (
                    <tr className="bg-muted/35">
                      <th
                        scope="row"
                        colSpan={dateKeys.length + 7}
                        className="sticky left-0 z-10 px-3 py-1.5 text-left text-[11px] font-semibold text-foreground border-b border-border bg-muted/45"
                      >
                        {row.groupLabel}
                      </th>
                    </tr>
                  )}
                  <tr className={`hover:bg-muted/20 ${isRowSelected ? 'bg-primary/5' : ''}`}>
                    <th
                      scope="row"
                      className="sticky left-0 z-10 bg-surface border-b border-r border-border px-3 py-1.5 text-left font-normal min-w-[230px]"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`Select employee ${row.employee.fullName}`}
                          checked={isRowSelected}
                          onChange={() => onToggleEmployeeRow(row.employee.id)}
                          className="rounded border-border print:hidden"
                        />
                        <div className="w-6 h-6 rounded-full bg-muted border border-border flex items-center justify-center text-[10px] font-semibold text-foreground shrink-0">
                          {row.employee.fullName
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((s) => s[0])
                            .join('')
                            .toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onInspectCell(row.employee.id, data.range.todayKey)}
                            className="font-medium text-foreground hover:text-primary text-left truncate block max-w-[140px]"
                          >
                            {row.employee.fullName}
                          </button>
                          <div className="text-[10px] text-muted-foreground tabular-nums truncate max-w-[145px]">
                            {row.employee.employeeCode || '—'} · {row.employee.departmentName || 'No dept'}
                          </div>
                        </div>
                      </div>
                    </th>

                    {row.cells.map((cell) => {
                      const meta = getStatusMeta(cell.primaryStatus);
                      const disp = getCellDisplaySummary(cell, displayMode);
                      const cellKey = `${row.employee.id}:${cell.dateKey}`;
                      const isCellSelected = selectedCellKeys.has(cellKey);
                      const cellText =
                        displayMode === 'ATTENDANCE'
                          ? meta.shortLabel
                          : displayMode === 'PAYROLL'
                            ? `${cell.payroll.payableUnits}`
                            : displayMode === 'WORKING_HOURS' && cell.hours.workMinutes > 0
                              ? formatMinutesShort(cell.hours.workMinutes)
                              : disp.primaryText;

                      return (
                        <td
                          key={cell.dateKey}
                          className={`border-b border-r border-border/60 text-center align-middle ${cellPad} ${isCellSelected ? 'ring-2 ring-inset ring-primary bg-primary/10' : ''}`}
                        >
                          <div className="flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                if (e.shiftKey || e.metaKey || e.ctrlKey) {
                                  e.preventDefault();
                                  onToggleCell(row.employee.id, cell.dateKey, e.shiftKey);
                                } else {
                                  onInspectCell(row.employee.id, cell.dateKey);
                                }
                              }}
                              title={`${row.employee.fullName} · ${cell.dateKey} · ${meta.label} (${disp.secondaryText}) — Click for timeline, Shift/Cmd+Click to select`}
                              aria-label={`${row.employee.fullName} ${cell.dateKey} ${meta.label}`}
                              className={`w-full rounded border px-1 py-0.5 font-medium tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${meta.badgeClass}`}
                            >
                              {cellText}
                            </button>
                            {(cell.indicators.hasOpenException || cell.payroll.isLocked) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] text-muted-foreground">
                                {cell.indicators.hasOpenException && (
                                  <ShieldAlert className="w-2.5 h-2.5 text-amber-600 dark:text-amber-400" />
                                )}
                                {cell.payroll.isLocked && <Lock className="w-2.5 h-2.5" />}
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}

                    <td className="border-b border-r border-border px-2 py-1.5 text-right tabular-nums font-medium text-emerald-700 dark:text-emerald-300">
                      {row.summary.presentDays}
                      {row.summary.halfDays > 0 ? `+${row.summary.halfDays * 0.5}` : ''}
                    </td>
                    <td className="border-b border-r border-border px-2 py-1.5 text-right tabular-nums text-rose-700 dark:text-rose-300">
                      {row.summary.absentDays}
                    </td>
                    <td className="border-b border-r border-border px-2 py-1.5 text-right tabular-nums text-sky-700 dark:text-sky-300">
                      {row.summary.paidLeaveDays + row.summary.unpaidLeaveDays}
                    </td>
                    <td className="border-b border-r border-border px-2 py-1.5 text-right tabular-nums text-foreground">
                      {formatMinutesShort(row.summary.totalActualMinutes)}
                    </td>
                    <td className="border-b border-r border-border px-2 py-1.5 text-right tabular-nums font-semibold text-foreground">
                      {row.summary.payableUnits}d
                    </td>
                    <td className="border-b border-border px-2 py-1.5 text-right tabular-nums text-amber-700 dark:text-amber-300">
                      {row.summary.openExceptionsCount}
                    </td>
                  </tr>
                </React.Fragment>
              );
            })}
          </tbody>

          <tfoot className="bg-muted/60 font-medium text-foreground tabular-nums">
            <tr>
              <th
                scope="row"
                className="sticky left-0 z-10 bg-muted px-3 py-2 text-left border-t border-r border-border"
              >
                Daily totals (visible page)
              </th>
              {dateKeys.map((dk) => {
                const t = colTotalByDate.get(dk);
                return (
                  <td key={dk} className="border-t border-r border-border/70 px-1 py-1.5 text-center text-[10px]">
                    <span className="text-emerald-700 dark:text-emerald-300" title="Present">{t?.presentCount ?? 0}</span>
                    {t && t.absentCount > 0 ? (
                      <span className="text-rose-700 dark:text-rose-300 ml-0.5" title="Absent">/{t.absentCount}</span>
                    ) : null}
                  </td>
                );
              })}
              <td className="border-t border-r border-border px-2 py-1.5 text-right">{data.workforceSummary.totalPresentDays}</td>
              <td className="border-t border-r border-border px-2 py-1.5 text-right">{data.workforceSummary.totalAbsentDays}</td>
              <td className="border-t border-r border-border px-2 py-1.5 text-right">{data.workforceSummary.totalLeaveDays}</td>
              <td className="border-t border-r border-border px-2 py-1.5 text-right">—</td>
              <td className="border-t border-r border-border px-2 py-1.5 text-right">{data.workforceSummary.totalPayableUnits}d</td>
              <td className="border-t border-border px-2 py-1.5 text-right">{data.workforceSummary.totalOpenExceptions}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Matrix Pagination Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs print:hidden">
        <div className="text-muted-foreground tabular-nums">
          Page {data.pagination.page} of {data.pagination.totalPages} ({data.pagination.total} employees total)
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={data.pagination.page <= 1}
            onClick={() => onPageChange(data.pagination.page - 1)}
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={data.pagination.page >= data.pagination.totalPages}
            onClick={() => onPageChange(data.pagination.page + 1)}
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
