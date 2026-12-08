'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { Smartphone, ShieldCheck, Ban, Check, RefreshCw, AlertTriangle, Activity } from 'lucide-react';
import { hrApi, AttendanceTrustedDeviceItem, AttendanceDeviceActivityResponse } from '@/lib/api/hr.api';
import { getOrCreateWebDeviceId, getWebDeviceLabel } from '@/lib/attendance/deviceIdentity';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

export interface TrustedDevicesManagerProps {
  workspaceId: string;
  canManage: boolean;
  onMessage?: (type: 'success' | 'error', text: string) => void;
}

export function TrustedDevicesManager({ workspaceId, canManage, onMessage }: TrustedDevicesManagerProps) {
  const [myDevices, setMyDevices] = useState<AttendanceTrustedDeviceItem[]>([]);
  const [workspaceDevices, setWorkspaceDevices] = useState<AttendanceTrustedDeviceItem[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState('web-ssr');
  const [replaceId, setReplaceId] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activityData, setActivityData] = useState<AttendanceDeviceActivityResponse | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

  const loadActivity = async (deviceId: string) => {
    setActivityLoading(true);
    try {
      const res = await hrApi.getTrustedDeviceActivity(workspaceId, deviceId, 25);
      setActivityData(res);
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to load device attendance activity history.');
    } finally {
      setActivityLoading(false);
    }
  };

  useEffect(() => {
    setCurrentDeviceId(getOrCreateWebDeviceId());
  }, []);

  const loadDevices = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    try {
      const [mine, all] = await Promise.all([
        hrApi.listMyTrustedDevices(workspaceId).catch(() => []),
        canManage ? hrApi.listWorkspaceTrustedDevices(workspaceId).catch(() => []) : Promise.resolve([]),
      ]);
      setMyDevices(Array.isArray(mine) ? mine : []);
      setWorkspaceDevices(Array.isArray(all) ? all : []);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, canManage]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const isDevicePendingOrTrusted = (status?: string | null) =>
    status === 'TRUSTED' || status === 'PENDING' || status === 'PENDING_APPROVAL';
  const currentDeviceLabel = getWebDeviceLabel();
  const hasTrusted = myDevices.some((d) => isDevicePendingOrTrusted(d.status));

  const handleRegisterCurrentBrowser = async () => {
    try {
      setBusyId('register-current');
      const created = await hrApi.registerMyTrustedDevice(workspaceId, {
        installationId: currentDeviceId,
        deviceLabel: currentDeviceLabel,
        platform: 'WEB',
        replaceDeviceId: replaceId || undefined,
      });
      setReplaceId('');
      await loadDevices();
      onMessage?.(
        'success',
        created.status === 'PENDING' || created.status === 'PENDING_APPROVAL'
          ? 'Browser registered and awaiting admin trust approval.'
          : 'This browser is now registered for attendance.',
      );
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to register browser device.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeOwn = async (deviceId: string) => {
    try {
      setBusyId(deviceId);
      await hrApi.revokeMyTrustedDevice(workspaceId, deviceId, 'Reported lost / replaced by user');
      await loadDevices();
      onMessage?.('success', 'Device trust revoked. Re-registration or approval is required for future punches.');
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to revoke device.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdminDecide = async (deviceId: string, decision: 'APPROVE' | 'REVOKE' | 'BLOCK') => {
    try {
      setBusyId(deviceId);
      await hrApi.decideTrustedDevice(workspaceId, deviceId, { decision, reason: `Admin decision: ${decision}` });
      await loadDevices();
      onMessage?.('success', `Device ${decision.toLowerCase()} completed.`);
    } catch (err: any) {
      onMessage?.('error', err?.message || 'Unable to update device trust status.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-muted-foreground" />
              <span>My Registered Attendance Devices</span>
            </CardTitle>
            <CardDescription className="text-xs">
              Current browser install ID: <code className="font-mono">{currentDeviceId}</code>
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasTrusted && (
              <select
                aria-label="Optional device to replace"
                value={replaceId}
                onChange={(e) => setReplaceId(e.target.value)}
                className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              >
                <option value="">Register alongside existing</option>
                {myDevices
                  .filter((d) => isDevicePendingOrTrusted(d.status))
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      Replace: {d.deviceLabel || d.label || d.platform}
                    </option>
                  ))}
              </select>
            )}
            <Button
              type="button"
              size="sm"
              variant={hasTrusted ? 'outline' : 'primary'}
              loading={busyId === 'register-current'}
              onClick={handleRegisterCurrentBrowser}
              className="text-xs gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{hasTrusted ? 'Verify / Register This Browser' : 'Register This Browser'}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0 divide-y divide-border">
          {loading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Loading registered devices...</div>
          ) : myDevices.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              No personal trusted devices registered yet. Register this browser or sign in on the mobile app.
            </div>
          ) : (
            myDevices.map((d) => (
              <div key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground">{d.deviceLabel || d.label || d.platform}</span>
                    {d.deviceLabel === currentDeviceLabel && (
                      <Badge variant="outline" className="text-[10px]">Matching Browser</Badge>
                    )}
                    <Badge
                      variant={
                        d.status === 'TRUSTED'
                          ? 'default'
                          : d.status === 'PENDING' || d.status === 'PENDING_APPROVAL'
                            ? 'warning'
                            : 'destructive'
                      }
                      className="text-[10px]"
                    >
                      {d.status}
                    </Badge>
                  </div>
                  <div className="text-[11px] font-mono text-muted-foreground">
                    {d.platform} · Record ID: {d.id.slice(0, 8)}...
                    {d.firstSeenAt ? ` · Registered ${new Date(d.firstSeenAt).toLocaleDateString()}` : ''}
                    {d.trustExpiresAt ? ` · Expires ${new Date(d.trustExpiresAt).toLocaleDateString()}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void loadActivity(d.id)}
                    className="h-7 text-[11px] gap-1"
                  >
                    <Activity className="w-3 h-3" /> History
                  </Button>
                  {isDevicePendingOrTrusted(d.status) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      loading={busyId === d.id}
                      onClick={() => void handleRevokeOwn(d.id)}
                      className="h-7 text-[11px] text-destructive gap-1"
                    >
                      <Ban className="w-3 h-3" /> Report Lost / Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
            <div>
              <CardTitle className="text-base">Workspace Employee Device Trust Governance</CardTitle>
              <CardDescription className="text-xs">
                Approve pending employee devices, revoke compromised bindings, or block suspicious installations.
              </CardDescription>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={loadDevices} className="h-7 text-xs gap-1">
              <RefreshCw className="w-3 h-3" /> Refresh
            </Button>
          </CardHeader>
          <CardContent className="p-0">
            {workspaceDevices.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">No employee devices registered in workspace yet.</div>
            ) : (
              <div tabIndex={0} role="region" aria-label="Workspace employee trusted devices" className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 border-b border-border text-muted-foreground text-[11px]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Employee</th>
                      <th scope="col" className="px-4 py-2.5">Device</th>
                      <th scope="col" className="px-4 py-2.5">Last Seen</th>
                      <th scope="col" className="px-4 py-2.5">Status</th>
                      <th scope="col" className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {workspaceDevices.map((d) => {
                      const empName = d.employee?.fullName || [d.employee?.firstName, d.employee?.lastName].filter(Boolean).join(' ') || 'Member';
                      return (
                        <tr key={d.id}>
                          <td className="px-4 py-2.5 font-medium text-foreground">
                            {empName}{' '}
                            <span className="font-mono text-[11px] text-muted-foreground">({d.employee?.employeeCode || '—'})</span>
                          </td>
                          <td className="px-4 py-2.5">
                            <div>{d.deviceLabel || d.label || d.platform}</div>
                            <div className="font-mono text-[10px] text-muted-foreground">{d.platform} · {d.id.slice(0, 8)}...</div>
                          </td>
                          <td className="px-4 py-2.5 text-muted-foreground font-mono text-[11px]">
                            {d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'Never'}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge
                              variant={
                                d.status === 'TRUSTED'
                                  ? 'default'
                                  : d.status === 'PENDING' || d.status === 'PENDING_APPROVAL'
                                    ? 'warning'
                                    : 'destructive'
                              }
                              className="text-[10px]"
                            >
                              {d.status}
                            </Badge>
                          </td>
                          <td className="px-4 py-2.5 text-right space-x-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => void loadActivity(d.id)}
                              className="h-7 text-[11px] gap-1"
                            >
                              <Activity className="w-3 h-3" /> Activity
                            </Button>
                            {d.status !== 'TRUSTED' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                loading={busyId === d.id}
                                onClick={() => void handleAdminDecide(d.id, 'APPROVE')}
                                className="h-7 text-[11px] gap-1"
                              >
                                <Check className="w-3 h-3" /> {d.status === 'EXPIRED' ? 'Renew Trust' : 'Approve'}
                              </Button>
                            )}
                            {d.status !== 'REVOKED' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                loading={busyId === d.id}
                                onClick={() => void handleAdminDecide(d.id, 'REVOKE')}
                                className="h-7 text-[11px]"
                              >
                                Revoke
                              </Button>
                            )}
                            {d.status !== 'BLOCKED' && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                loading={busyId === d.id}
                                onClick={() => void handleAdminDecide(d.id, 'BLOCK')}
                                className="h-7 text-[11px] text-destructive"
                              >
                                <AlertTriangle className="w-3 h-3 mr-1" /> Block
                              </Button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {(activityLoading || activityData) && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Activity className="w-4 h-4 text-muted-foreground" />
                <span>
                  Device Attendance Activity History
                  {activityData?.device ? ` — ${activityData.device.deviceLabel || activityData.device.platform}` : ''}
                </span>
              </CardTitle>
              <CardDescription className="text-xs">
                Recent attendance punches recorded with this privacy-preserved installation identifier.
              </CardDescription>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setActivityData(null)} className="h-7 text-xs">
              Close
            </Button>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-border text-xs">
            {activityLoading ? (
              <div className="p-5 text-center text-muted-foreground">Loading device punch history...</div>
            ) : !activityData || activityData.events.length === 0 ? (
              <div className="p-5 text-center text-muted-foreground">No attendance events recorded on this device yet.</div>
            ) : (
              activityData.events.map((ev) => (
                <div key={ev.id} className="p-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-foreground">
                      {ev.eventType} via {ev.method} ({ev.workMode})
                    </div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {new Date(ev.occurredAt).toLocaleString()} · {ev.dateKey}
                      {ev.location?.placeName ? ` · ${ev.location.placeName}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {ev.geofenceStatus && <Badge variant="outline" className="text-[10px]">Geo: {ev.geofenceStatus}</Badge>}
                    {ev.networkStatus && <Badge variant="outline" className="text-[10px]">Net: {ev.networkStatus}</Badge>}
                    <Badge
                      variant={ev.riskLevel === 'HIGH' || ev.riskLevel === 'CRITICAL' ? 'destructive' : 'secondary'}
                      className="text-[10px]"
                    >
                      {ev.riskLevel || 'LOW'} ({ev.riskScore ?? 0})
                    </Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
