'use client';

import React, { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { AttendanceAnalyticsResponse } from '@/lib/api/hr.api';

interface Props {
  data: AttendanceAnalyticsResponse | null | undefined;
  loading?: boolean;
  isSelfServiceOnly?: boolean;
}

type ChartGroupTab = 'ALL' | 'TRENDS' | 'HOURS' | 'TIMING' | 'CHANNELS';

function HorizontalBarList({
  rows,
  emptyText = 'No recorded data in this period.',
}: {
  rows: Array<{ label: string; value: number; display?: string; tone?: 'default' | 'success' | 'warning' | 'danger' }>;
  emptyText?: string;
}) {
  if (!rows.length || rows.every((r) => r.value === 0)) {
    return <div className="py-6 text-center text-xs text-muted-foreground">{emptyText}</div>;
  }
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      {rows.map((row, i) => {
        const pct = Math.min(100, Math.round((row.value / max) * 100));
        const barColor =
          row.tone === 'success'
            ? 'bg-success'
            : row.tone === 'warning'
              ? 'bg-warning'
              : row.tone === 'danger'
                ? 'bg-destructive'
                : 'bg-primary';
        return (
          <div key={`${i}:${row.label}`} className="space-y-1 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground truncate">{row.label}</span>
              <span className="font-medium text-foreground tabular-nums shrink-0">{row.display ?? row.value}</span>
            </div>
            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function VerticalBarStrip({
  bars,
  valueSuffix = '',
  emptyText = 'No data available.',
}: {
  bars: Array<{ label: string; value: number | null; secondaryValue?: number | null; title?: string }>;
  valueSuffix?: string;
  emptyText?: string;
}) {
  if (!bars.length || bars.every((b) => !b.value && !b.secondaryValue)) {
    return <div className="py-8 text-center text-xs text-muted-foreground">{emptyText}</div>;
  }
  const maxVal = Math.max(
    1,
    ...bars.map((b) => Math.max(b.value ?? 0, b.secondaryValue ?? 0)),
  );
  return (
    <div className="overflow-x-auto pb-1">
      <div className="min-w-[320px] flex items-end gap-1.5 h-32 pt-4">
        {bars.map((b, i) => {
          const h1 = b.value != null ? Math.max(b.value > 0 ? 6 : 0, Math.round((b.value / maxVal) * 92)) : 0;
          const h2 =
            b.secondaryValue != null
              ? Math.max(b.secondaryValue > 0 ? 6 : 0, Math.round((b.secondaryValue / maxVal) * 92))
              : 0;
          return (
            <div
              // Labels are shortened (MM-DD, first letters) and can repeat; the position is unique (WEB-KEY-001)
              key={`${i}:${b.label}`}
              title={b.title || `${b.label}: ${b.value ?? 'N/A'}${valueSuffix}`}
              className="flex-1 min-w-[20px] flex flex-col items-center gap-1"
            >
              <div className="w-full flex items-end justify-center gap-0.5 h-24">
                <div
                  className="w-2.5 sm:w-3 rounded-t bg-primary transition-all"
                  style={{ height: `${h1}%` }}
                />
                {b.secondaryValue != null && (
                  <div
                    className="w-2.5 sm:w-3 rounded-t bg-success/75 transition-all"
                    style={{ height: `${h2}%` }}
                  />
                )}
              </div>
              <span className="text-[10px] text-muted-foreground tabular-nums truncate max-w-full">
                {b.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="p-4 rounded-xl border border-border bg-background space-y-3">
      <div>
        <h4 className="text-xs font-semibold text-foreground">{title}</h4>
        {subtitle && <p className="text-[11px] text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function AttendanceAnalyticsWidget({ data, loading, isSelfServiceOnly }: Props) {
  const [group, setGroup] = useState<ChartGroupTab>('TRENDS');

  if (loading && !data) {
    return (
      <Card>
        <CardContent className="p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="h-44 bg-muted/40 rounded-xl animate-pulse" />
            <div className="h-44 bg-muted/40 rounded-xl animate-pulse" />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (!data) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-xs text-muted-foreground">
          Analytics charts are unavailable for the current workspace view.
        </CardContent>
      </Card>
    );
  }

  const tabs: Array<{ key: ChartGroupTab; label: string }> = [
    { key: 'TRENDS', label: 'Trends & presence' },
    { key: 'HOURS', label: 'Hours & overtime' },
    { key: 'TIMING', label: 'Timing & breaks' },
    { key: 'CHANNELS', label: isSelfServiceOnly ? 'Methods & safety' : 'Org, channels & risk' },
    { key: 'ALL', label: 'All 14 charts' },
  ];

  const showTrends = group === 'TRENDS' || group === 'ALL';
  const showHours = group === 'HOURS' || group === 'ALL';
  const showTiming = group === 'TIMING' || group === 'ALL';
  const showChannels = group === 'CHANNELS' || group === 'ALL';

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-sm font-semibold">
              <BarChart3 className="w-4 h-4 text-primary" />
              Attendance Analytics Suite
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              Window: {data.range.fromKey} to {data.range.toKey} ({data.range.bucketType.toLowerCase()} buckets)
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Attendance analytics chart groups"
            className="flex items-center gap-1 overflow-x-auto p-0.5 rounded-lg border border-border bg-background no-scrollbar"
          >
            {tabs.map((t) => {
              const selected = group === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setGroup(t.key)}
                  className={`shrink-0 h-7 px-2.5 rounded-md text-xs font-medium transition-colors ${
                    selected ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </CardHeader>

      <CardContent className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-0">
        {showTrends && (
          <>
            {/* 1. Attendance Rate Trend */}
            <ChartCard title="1. Attendance Trend Over Time" subtitle="Present on-time + late + half-day rate % per interval">
              <VerticalBarStrip
                bars={data.attendanceTrend.map((d) => ({
                  label: d.label.slice(5),
                  value: d.attendanceRate ?? 0,
                  title: `${d.label}: ${d.attendanceRate != null ? `${d.attendanceRate}%` : 'N/A'} (${d.present} present, ${d.late} late, ${d.absent} absent)`,
                }))}
                valueSuffix="%"
              />
            </ChartCard>

            {/* 2. Present vs Late vs Leave vs Absent */}
            <ChartCard title="2. Daily Status Distribution" subtitle="Total employee-days breakdown across range">
              <HorizontalBarList
                rows={data.presentVsAbsentDistribution.map((d) => ({
                  label: d.label,
                  value: d.count,
                  tone:
                    d.key === 'PRESENT_ON_TIME'
                      ? 'success'
                      : d.key === 'LATE' || d.key === 'HALF_DAY'
                        ? 'warning'
                        : d.key === 'ABSENT'
                          ? 'danger'
                          : 'default',
                }))}
              />
            </ChartCard>

            {/* 3. Weekly Compliance Heatmap */}
            <ChartCard title="3. Weekly Compliance Heatmap" subtitle="Attendance adherence across Monday–Sunday">
              <div className="grid grid-cols-7 gap-1.5 pt-2">
                {data.weeklyHeatmap.map((cell) => {
                  const rate = cell.attendanceRate;
                  const toneClass =
                    rate == null
                      ? 'bg-muted/30 border-border text-muted-foreground'
                      : rate >= 90
                        ? 'bg-success/15 border-success/30 text-success'
                        : rate >= 75
                          ? 'bg-warning/15 border-warning/30 text-warning'
                          : 'bg-destructive/15 border-destructive/30 text-destructive';
                  return (
                    <div
                      key={cell.weekday}
                      className={`p-2 rounded-lg border text-center tabular-nums ${toneClass}`}
                      title={`${cell.label}: ${cell.present} present, ${cell.late} late, ${cell.absent} absent`}
                    >
                      <div className="text-[11px] font-medium">{cell.label}</div>
                      <div className="text-xs font-semibold mt-1">{rate != null ? `${rate}%` : 'N/A'}</div>
                    </div>
                  );
                })}
              </div>
            </ChartCard>

            {/* 4. Exception & Verification Flag Trend */}
            <ChartCard title="4. Exception & Discrepancy Trend" subtitle="Open discrepancies, flagged reviews & offline conflicts">
              <VerticalBarStrip
                bars={data.exceptionTrends.map((e) => ({
                  label: e.label.slice(5),
                  value: e.openExceptions + e.flaggedReviews + e.offlineConflicts,
                  title: `${e.label}: ${e.openExceptions} discrepancies, ${e.flaggedReviews} verification flags, ${e.offlineConflicts} conflicts`,
                }))}
              />
            </ChartCard>
          </>
        )}

        {showHours && (
          <>
            {/* 5. Expected vs Actual Worked Hours */}
            <ChartCard title="5. Expected vs Actual Worked Hours" subtitle="Primary blue = Target hrs · Green = Actual logged hrs">
              <VerticalBarStrip
                bars={data.expectedVsActualHours.map((h) => ({
                  label: h.label.slice(5),
                  value: h.expectedHours,
                  secondaryValue: h.actualHours,
                  title: `${h.label}: Actual ${h.actualHours}h vs Target ${h.expectedHours}h`,
                }))}
                valueSuffix="h"
              />
            </ChartCard>

            {/* 6. Overtime Trend */}
            <ChartCard title="6. Overtime Trend (Approved vs Raw)" subtitle="Blue = Approved payable OT hrs · Green = Raw OT hrs">
              <VerticalBarStrip
                bars={data.overtimeTrend.map((o) => ({
                  label: o.label.slice(5),
                  value: o.approvedOvertimeHours,
                  secondaryValue: o.rawOvertimeHours,
                  title: `${o.label}: Approved ${o.approvedOvertimeHours}h / Raw ${o.rawOvertimeHours}h`,
                }))}
                valueSuffix="h"
              />
            </ChartCard>
          </>
        )}

        {showTiming && (
          <>
            {/* 7. Late Arrivals Trend */}
            <ChartCard title="7. Late Arrivals & Avg Lateness" subtitle="Late arrival headcounts across selected range">
              <VerticalBarStrip
                bars={data.lateArrivalTrend.map((l) => ({
                  label: l.label.slice(5),
                  value: l.lateCount,
                  title: `${l.label}: ${l.lateCount} late (avg ${l.avgLateMinutes ?? 0}m)`,
                }))}
              />
            </ChartCard>

            {/* 8. Check-In Hour Distribution */}
            <ChartCard title="8. Check-In Timing Distribution" subtitle="Hourly arrival curve in workspace timezone">
              <VerticalBarStrip
                bars={data.checkInTimeDistribution.map((c) => ({
                  label: c.hour,
                  value: c.count,
                  title: `${c.hour}: ${c.count} check-ins`,
                }))}
              />
            </ChartCard>

            {/* 9. Break Duration Distribution */}
            <ChartCard title="9. Break Duration & Categories" subtitle="Session duration distribution across workdays">
              <div className="space-y-3">
                <HorizontalBarList
                  rows={data.breakDurationDistribution.buckets.map((b) => ({
                    label: b.label,
                    value: b.count,
                  }))}
                />
                {data.breakDurationDistribution.byCategory.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border">
                    {data.breakDurationDistribution.byCategory.map((c) => (
                      <Badge key={c.category} variant="outline" className="tabular-nums">
                        {c.category}: {c.count} ({c.totalMinutes}m)
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            </ChartCard>

            {/* 10. 24-Hour Workforce Availability */}
            <ChartCard title="10. Hourly Workforce Availability" subtitle="Active working session coverage across 24 hours">
              <VerticalBarStrip
                bars={data.hourlyWorkforceAvailability
                  .filter((_, idx) => idx % 2 === 0)
                  .map((h) => ({
                    label: h.label.slice(0, 2),
                    value: h.activeCount,
                    secondaryValue: h.scheduledCount,
                    title: `${h.label}: ${h.activeCount} active, ${h.onBreakCount} break, ${h.scheduledCount} scheduled`,
                  }))}
              />
            </ChartCard>
          </>
        )}

        {showChannels && (
          <>
            {/* 11. Department Comparison */}
            {!isSelfServiceOnly && (
              <ChartCard title="11. Department Attendance Comparison" subtitle="Attendance % across visible departments">
                <HorizontalBarList
                  rows={data.departmentComparison.map((d) => ({
                    label: d.name,
                    value: d.attendanceRate ?? 0,
                    display: d.attendanceRate != null ? `${d.attendanceRate}% (${d.presentCount}/${d.scheduledCount})` : 'N/A',
                    tone: d.attendanceRate == null ? 'default' : d.attendanceRate >= 90 ? 'success' : d.attendanceRate >= 75 ? 'warning' : 'danger',
                  }))}
                />
              </ChartCard>
            )}

            {/* 12. Branch Comparison */}
            {!isSelfServiceOnly && (
              <ChartCard title="12. Branch / Location Comparison" subtitle="Attendance % across branches">
                <HorizontalBarList
                  rows={data.branchComparison.map((b) => ({
                    label: b.name,
                    value: b.attendanceRate ?? 0,
                    display: b.attendanceRate != null ? `${b.attendanceRate}% (${b.presentCount}/${b.scheduledCount})` : 'N/A',
                    tone: b.attendanceRate == null ? 'default' : b.attendanceRate >= 90 ? 'success' : b.attendanceRate >= 75 ? 'warning' : 'danger',
                  }))}
                />
              </ChartCard>
            )}

            {/* 13. Capture Method Distribution */}
            <ChartCard title="13. Capture Method & Channel Mix" subtitle="GPS, QR, Selfie, Biometric, Web, Mobile & Offline punches">
              <HorizontalBarList
                rows={data.methodDistribution.map((m) => ({
                  label: m.method.replace(/_/g, ' '),
                  value: m.count,
                }))}
              />
            </ChartCard>

            {/* 14. Verification Outcomes */}
            <ChartCard
              title="14. Verification Outcomes & Risk"
              subtitle={`Active pending reviews: ${data.pendingReviewsCount}`}
            >
              <HorizontalBarList
                rows={data.verificationOutcomeDistribution.map((v) => ({
                  label: v.status.replace(/_/g, ' '),
                  value: v.count,
                  tone:
                    v.status === 'VERIFIED'
                      ? 'success'
                      : v.status === 'REVIEW_REQUIRED'
                        ? 'warning'
                        : v.status === 'FLAGGED' || v.status === 'FAILED'
                          ? 'danger'
                          : 'default',
                }))}
              />
            </ChartCard>
          </>
        )}
      </CardContent>
    </Card>
  );
}
