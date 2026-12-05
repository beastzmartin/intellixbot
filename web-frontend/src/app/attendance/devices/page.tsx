'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { Activity, RefreshCw, CheckCircle2, AlertTriangle, ArrowLeft, MapPin } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrApi, AttendanceSourceStatus } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';

export default function AttendanceSourcesPage() {
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [sources, setSources] = useState<AttendanceSourceStatus[]>([]);
  const [openDiscrepancies, setOpenDiscrepancies] = useState(0);
  const [windowDays, setWindowDays] = useState(30);
  const [loading, setLoading] = useState(true);

  const loadSources = useCallback(async () => {
    if (!activeWorkspaceId) {
      setSources([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const data = await hrApi.getAttendanceSources(activeWorkspaceId);
      setSources(data.sources || []);
      setOpenDiscrepancies(data.openDiscrepancies || 0);
      setWindowDays(data.windowDays || 30);
    } catch {
      setSources([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link href="/attendance" className="hover:text-foreground inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Attendance Dashboard</span>
            </Link>
            <span>/</span>
            <span className="text-foreground">Capture Sources</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <span>Attendance Capture Sources & Sync</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Live {windowDays}-day ingestion telemetry across Web/Mobile tracker, GPS geofencing, Leave reconciliation, and manual adjustments.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/location-intelligence">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Geofence Places</span>
            </Button>
          </Link>
          <Button size="sm" variant="outline" onClick={loadSources} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {openDiscrepancies > 0 && (
        <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>
              <strong className="font-mono">{openDiscrepancies}</strong> attendance record(s) have unresolved discrepancies (missing punch, geofence mismatch, or leave conflict).
            </span>
          </span>
          <Link href="/attendance" className="font-medium underline text-foreground shrink-0">
            Review in Attendance Log
          </Link>
        </div>
      )}

      {loading ? (
        <Card className="p-10 text-center text-xs text-muted-foreground">Loading attendance capture sources...</Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sources.map((src) => {
            const isUnconfigured = src.status === 'INTEGRATION_NOT_CONFIGURED';
            return (
              <Card key={src.key} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm">{src.label}</CardTitle>
                    <Badge
                      variant={isUnconfigured ? 'secondary' : 'default'}
                      className="text-[10px]"
                    >
                      {src.status.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  <CardDescription className="text-xs">{src.description}</CardDescription>
                </CardHeader>
                <CardContent className="pt-0 flex items-center justify-between text-xs border-t border-border mt-2 pt-3">
                  <span className="text-muted-foreground">{windowDays}d records</span>
                  <span className="font-mono font-semibold text-foreground tabular-nums inline-flex items-center gap-1.5">
                    {!isUnconfigured && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} />}
                    {src.recordsCount30d}
                  </span>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
