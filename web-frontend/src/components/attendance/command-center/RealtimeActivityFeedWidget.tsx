'use client';

import React from 'react';
import { Activity, Coffee, LogIn, LogOut, MapPin, ShieldAlert, Wrench } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { AttendanceActivityFeedResponse } from '@/lib/api/hr.api';

interface Props {
  data: AttendanceActivityFeedResponse | null | undefined;
  loading?: boolean;
  onLoadMore?: () => void;
  onInspectEmployee: (employeeId: string) => void;
}

function eventLabelAndIcon(eventType: string) {
  switch (eventType) {
    case 'CHECK_IN':
      return { label: 'Checked in', Icon: LogIn, tone: 'text-success' };
    case 'CHECK_OUT':
      return { label: 'Checked out', Icon: LogOut, tone: 'text-muted-foreground' };
    case 'BREAK_START':
      return { label: 'Started break', Icon: Coffee, tone: 'text-warning' };
    case 'BREAK_END':
      return { label: 'Resumed from break', Icon: Coffee, tone: 'text-primary' };
    case 'MANUAL_ADJUSTMENT':
      return { label: 'Manual adjustment', Icon: Wrench, tone: 'text-primary' };
    default:
      return { label: eventType.replace(/_/g, ' '), Icon: Activity, tone: 'text-foreground' };
  }
}

export function RealtimeActivityFeedWidget({ data, loading, onLoadMore, onInspectEmployee }: Props) {
  const items = data?.items || [];

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="w-4 h-4 text-primary" />
            Real-Time Punch Stream
          </CardTitle>
          <span className="text-[11px] text-muted-foreground tabular-nums">{items.length} recent</span>
        </div>
      </CardHeader>
      <CardContent className="flex-1 flex flex-col justify-between gap-3 pt-0">
        {items.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-border rounded-lg text-xs text-muted-foreground">
            {loading ? 'Loading punch events...' : 'No attendance punch events recorded in this window.'}
          </div>
        ) : (
          <ul className="space-y-2 max-h-[420px] overflow-y-auto pr-1" aria-label="Attendance activity log">
            {items.map((item) => {
              const { label, Icon, tone } = eventLabelAndIcon(item.eventType);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onInspectEmployee(item.employeeId)}
                    className="w-full text-left flex items-start gap-2.5 p-2.5 rounded-lg border border-border bg-surface hover:bg-surface-hover transition-colors"
                  >
                    <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${tone}`} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground truncate">{item.employeeName}</span>
                        <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                          {new Date(item.occurredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1.5">
                        <span>{label}</span>
                        <span>· {item.method}</span>
                        {item.workMode !== 'ON_SITE' && <span>· {item.workMode}</span>}
                        {item.locationLabel && (
                          <span className="inline-flex items-center gap-0.5">
                            <MapPin className="w-3 h-3" /> {item.locationLabel}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {item.geofenceStatus === 'OUTSIDE' && (
                          <Badge variant="warning">Outside geofence</Badge>
                        )}
                        {item.isOffline && (
                          <Badge variant={item.conflictStatus === 'CONFLICT' ? 'destructive' : 'secondary'}>
                            Offline {item.conflictStatus === 'CONFLICT' ? 'conflict' : 'synced'}
                          </Badge>
                        )}
                        {(item.riskLevel === 'HIGH' || item.riskLevel === 'CRITICAL') && (
                          <Badge variant="destructive" className="gap-1">
                            <ShieldAlert className="w-3 h-3" /> {item.riskLevel} risk
                          </Badge>
                        )}
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {data?.hasMore && onLoadMore && (
          <Button type="button" variant="outline" size="sm" onClick={onLoadMore} loading={loading}>
            Load earlier events
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
