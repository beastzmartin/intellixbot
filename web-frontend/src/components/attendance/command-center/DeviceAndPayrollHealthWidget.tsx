'use client';

import React from 'react';
import Link from 'next/link';
import { CheckCircle2, Cpu, FileCheck2, QrCode, ShieldAlert } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { AttendanceCommandCenterOverviewResponse } from '@/lib/api/hr.api';

interface Props {
  health: AttendanceCommandCenterOverviewResponse['deviceAndPayrollHealth'] | null | undefined;
}

export function DeviceAndPayrollHealthWidget({ health }: Props) {
  if (!health) return null;

  const { devices, payrollReadiness } = health;

  return (
    <Card className="h-full">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Cpu className="w-4 h-4 text-primary" />
            Channels, Devices &amp; Payroll Readiness
          </CardTitle>
          <Badge
            variant={
              devices.status === 'HEALTHY'
                ? 'success'
                : devices.status === 'ATTENTION_REQUIRED'
                  ? 'warning'
                  : 'outline'
            }
          >
            {devices.status === 'HEALTHY'
              ? 'Healthy'
              : devices.status === 'ATTENTION_REQUIRED'
                ? 'Attention required'
                : 'Not configured'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-0 text-xs">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border">
            <div className="text-[11px] text-muted-foreground flex items-center gap-1">
              <QrCode className="w-3 h-3" /> QR terminals
            </div>
            <div className="mt-1 text-base font-semibold tabular-nums">{devices.activeQrTerminalsCount}</div>
          </div>
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border">
            <div className="text-[11px] text-muted-foreground">Hardware adapters</div>
            <div className="mt-1 text-base font-semibold tabular-nums">
              {devices.activeAdaptersCount}
              {devices.failedAdaptersCount > 0 && (
                <span className="text-xs text-destructive ml-1">({devices.failedAdaptersCount} err)</span>
              )}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border">
            <div className="text-[11px] text-muted-foreground">24h sync errors</div>
            <div className={`mt-1 text-base font-semibold tabular-nums ${devices.failedSyncLogs24h > 0 ? 'text-destructive' : ''}`}>
              {devices.failedSyncLogs24h}
            </div>
          </div>
          <div className="p-2.5 rounded-lg bg-muted/40 border border-border">
            <div className="text-[11px] text-muted-foreground">Offline conflicts</div>
            <div className={`mt-1 text-base font-semibold tabular-nums ${devices.offlineConflictsCount > 0 ? 'text-warning' : ''}`}>
              {devices.offlineConflictsCount}
            </div>
          </div>
        </div>

        {devices.status === 'INTEGRATION_NOT_CONFIGURED' && (
          <div className="p-3 rounded-lg bg-muted/30 border border-border text-muted-foreground">
            Integration Not Configured: Register QR kiosks or biometric webhook adapters in Attendance Settings to ingest automated terminal punches.
          </div>
        )}

        {payrollReadiness && (
          <div className="p-3 rounded-lg border border-border bg-background space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5 text-primary" />
                Payroll Attendance Period{' '}
                {payrollReadiness.currentPeriod ? `(${payrollReadiness.currentPeriod.periodKey})` : ''}
              </span>
              {payrollReadiness.isReadyToLock ? (
                <Badge variant="success" className="gap-1">
                  <CheckCircle2 className="w-3 h-3" /> Ready for lock
                </Badge>
              ) : (
                <Badge variant="warning" className="gap-1">
                  <ShieldAlert className="w-3 h-3" /> Blockers open
                </Badge>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
              <span>
                Period status:{' '}
                <strong className="text-foreground">
                  {payrollReadiness.currentPeriod?.status || 'No open HRMS period'}
                </strong>
              </span>
              <span>
                Open discrepancies: <strong className="text-foreground">{payrollReadiness.openDiscrepanciesCount}</strong>
              </span>
              <span>
                Pending verification: <strong className="text-foreground">{payrollReadiness.pendingVerificationsCount}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link href="/attendance/settings" className="text-primary hover:underline font-medium">
                Manage policies &amp; rules
              </Link>
              <Link href="/attendance/devices" className="text-primary hover:underline font-medium">
                Devices &amp; QR terminals
              </Link>
              <Link href="/attendance/reports" className="text-primary hover:underline font-medium">
                Open attendance reports
              </Link>
              <Link href="/hrms/payroll" className="text-primary hover:underline font-medium">
                Payroll console
              </Link>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
