'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  Activity,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
  MapPin,
  QrCode,
  Cpu,
  Plus,
  Copy,
  Fingerprint,
  Smartphone,
  ShieldAlert,
  Power,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrApi,
  AttendanceSourceStatus,
  AttendanceQrTerminalItem,
  AttendanceQrVerificationHistoryItem,
  AttendanceDeviceAdapterItem,
  AttendanceEmployeeCredentialItem,
  AttendancePunchEventItem,
  AttendancePolicyMetadata,
  EmployeeProfile,
} from '@/lib/api/hr.api';
import { QrSvgRenderer } from '@/components/attendance/verification/QrSvgRenderer';
import { TrustedDevicesManager } from '@/components/attendance/verification/TrustedDevicesManager';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

export default function AttendanceSourcesPage() {
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canManage = hasPermission('attendance.devices.manage') || hasPermission('attendance.manage');

  const [sources, setSources] = useState<AttendanceSourceStatus[]>([]);
  const [openDiscrepancies, setOpenDiscrepancies] = useState(0);
  const [windowDays, setWindowDays] = useState(30);
  const [qrTerminals, setQrTerminals] = useState<AttendanceQrTerminalItem[]>([]);
  const [adapters, setAdapters] = useState<AttendanceDeviceAdapterItem[]>([]);
  const [credentials, setCredentials] = useState<AttendanceEmployeeCredentialItem[]>([]);
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [punchEvents, setPunchEvents] = useState<AttendancePunchEventItem[]>([]);
  const [meta, setMeta] = useState<AttendancePolicyMetadata | null>(null);
  const [qrHistory, setQrHistory] = useState<AttendanceQrVerificationHistoryItem[]>([]);
  const [activeTab, setActiveTab] = useState<'sources' | 'trusted-devices' | 'telemetry'>('sources');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  // Live rotating kiosk QR dialog
  const [kioskTerminal, setKioskTerminal] = useState<AttendanceQrTerminalItem | null>(null);
  const [issuedQr, setIssuedQr] = useState<{ token: string; expiresAt: string; rotationSeconds: number } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Create dialogs
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrName, setQrName] = useState('');
  const [qrRotation, setQrRotation] = useState(60);
  const [qrBranchId, setQrBranchId] = useState('');
  const [qrLocationId, setQrLocationId] = useState('');

  const [adapterModalOpen, setAdapterModalOpen] = useState(false);
  const [adapterName, setAdapterName] = useState('');
  const [adapterProvider, setAdapterProvider] = useState('WEBHOOK_PUSH');
  const [revealedSecret, setRevealedSecret] = useState<{ name: string; secret: string; id: string } | null>(null);

  const [credModalOpen, setCredModalOpen] = useState(false);
  const [credEmpId, setCredEmpId] = useState('');
  const [credBadgeId, setCredBadgeId] = useState('');
  const [credType, setCredType] = useState('BIOMETRIC_BADGE');

  const loadAll = useCallback(async () => {
    if (!activeWorkspaceId) {
      setSources([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [srcRes, qrRes, adapterRes, credRes, empRes, punchRes, metaRes, qrHistRes] = await Promise.all([
        hrApi.getAttendanceSources(activeWorkspaceId),
        hrApi.listQrTerminals(activeWorkspaceId).catch(() => []),
        canManage ? hrApi.listDeviceAdapters(activeWorkspaceId).catch(() => ({ activeCredentialsCount: 0, adapters: [] })) : Promise.resolve({ activeCredentialsCount: 0, adapters: [] }),
        hrApi.listCredentials(activeWorkspaceId).catch(() => []),
        canManage ? hrApi.listEmployees(activeWorkspaceId).catch(() => []) : Promise.resolve([]),
        hrApi.listPunchEvents(activeWorkspaceId, { limit: 35 }).catch(() => []),
        canManage ? hrApi.getAttendancePolicyMetadata(activeWorkspaceId).catch(() => null) : Promise.resolve(null),
        hrApi.getQrVerificationHistory(activeWorkspaceId, { limit: 40 }).catch(() => []),
      ]);
      setSources(srcRes.sources || []);
      setOpenDiscrepancies(srcRes.openDiscrepancies || 0);
      setWindowDays(srcRes.windowDays || 30);
      setQrTerminals(Array.isArray(qrRes) ? qrRes : []);
      setAdapters(Array.isArray(adapterRes?.adapters) ? adapterRes.adapters : []);
      setCredentials(Array.isArray(credRes) ? credRes : []);
      setEmployees(Array.isArray(empRes) ? empRes : []);
      setPunchEvents(Array.isArray(punchRes) ? punchRes : []);
      setMeta(metaRes);
      setQrHistory(Array.isArray(qrHistRes) ? qrHistRes : []);
    } catch {
      setSources([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch, canManage]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const fetchTokenForKiosk = useCallback(async (terminal: AttendanceQrTerminalItem) => {
    if (!activeWorkspaceId) return;
    try {
      const tok = await hrApi.issueQrToken(activeWorkspaceId, terminal.id);
      setIssuedQr(tok);
    } catch (err: any) {
      setNotice(err?.message || 'Unable to issue rotating QR token');
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!kioskTerminal) return;
    fetchTokenForKiosk(kioskTerminal);
    const interval = Math.max(15, kioskTerminal.rotationSeconds || 60) * 1000;
    const timer = setInterval(() => fetchTokenForKiosk(kioskTerminal), interval);
    return () => clearInterval(timer);
  }, [kioskTerminal, fetchTokenForKiosk]);

  useEffect(() => {
    if (!issuedQr?.expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((new Date(issuedQr.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const tick = setInterval(update, 1000);
    return () => clearInterval(tick);
  }, [issuedQr?.expiresAt]);

  const handleCreateQrTerminal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !qrName.trim()) return;
    await hrApi.createQrTerminal(activeWorkspaceId, {
      name: qrName.trim(),
      rotationSeconds: qrRotation,
      branchId: qrBranchId || undefined,
      locationId: qrLocationId || undefined,
    });
    setQrName('');
    setQrBranchId('');
    setQrLocationId('');
    setQrModalOpen(false);
    await loadAll();
  };

  const handleToggleQrTerminal = async (terminal: AttendanceQrTerminalItem) => {
    if (!activeWorkspaceId || !canManage) return;
    try {
      await hrApi.toggleQrTerminal(activeWorkspaceId, terminal.id, !terminal.isActive);
      await loadAll();
      setNotice(`QR terminal "${terminal.name}" ${terminal.isActive ? 'paused' : 'activated'}.`);
    } catch (err: any) {
      setNotice(err?.message || 'Unable to toggle QR terminal status.');
    }
  };

  const handleCreateAdapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !adapterName.trim()) return;
    const res = await hrApi.createDeviceAdapter(activeWorkspaceId, {
      name: adapterName.trim(),
      providerType: adapterProvider,
    });
    setAdapterName('');
    setAdapterModalOpen(false);
    if (res.webhookSecretOnce) {
      setRevealedSecret({ name: res.adapter.name, id: res.adapter.id, secret: res.webhookSecretOnce });
    }
    await loadAll();
  };

  const handleEnrollCred = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !credEmpId || !credBadgeId.trim()) return;
    await hrApi.enrollCredential(activeWorkspaceId, {
      employeeId: credEmpId,
      externalBadgeId: credBadgeId.trim(),
      credentialType: credType,
    });
    setCredBadgeId('');
    setCredModalOpen(false);
    await loadAll();
  };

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
            <span className="text-foreground">Channels &amp; Devices</span>
          </div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <span>Attendance Channels, QR Kiosks &amp; Device Adapters</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Live {windowDays}-day telemetry across Web/Mobile tracker, Geofencing, Rotating Office QR terminals, Selfie proof, Offline Sync, and External Biometric Adapters.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/location-intelligence">
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <MapPin className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Geofence Places</span>
            </Button>
          </Link>
          <Button size="sm" variant="outline" onClick={loadAll} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {notice && (
        <div role="status" className="p-3 rounded-lg border border-border bg-surface text-xs text-foreground">
          {notice}
        </div>
      )}

      <div role="tablist" aria-label="Attendance devices sections" className="flex gap-2 border-b border-border pb-2 text-xs">
        {[
          { key: 'sources' as const, label: 'Capture Sources & QR Kiosks', icon: QrCode },
          { key: 'trusted-devices' as const, label: 'Trusted Devices', icon: Smartphone },
          { key: 'telemetry' as const, label: `Punch Verification Telemetry (${punchEvents.length})`, icon: ShieldAlert },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors ${
                active ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'trusted-devices' && activeWorkspaceId ? (
        <TrustedDevicesManager
          workspaceId={activeWorkspaceId}
          canManage={canManage}
          onMessage={(_type, text) => setNotice(text)}
        />
      ) : activeTab === 'telemetry' ? (
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <CardTitle className="text-base">Recent Verification & Punch Telemetry</CardTitle>
            <CardDescription className="text-xs">
              Sanitized device, network, geofence, and risk outcomes across recent punch attempts.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {punchEvents.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">No punch telemetry events recorded yet.</div>
            ) : (
              <div tabIndex={0} role="region" aria-label="Punch verification telemetry" className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 border-b border-border text-muted-foreground text-[11px]">
                    <tr>
                      <th scope="col" className="px-4 py-2.5">Time & Employee</th>
                      <th scope="col" className="px-4 py-2.5">Event / Method</th>
                      <th scope="col" className="px-4 py-2.5">Geo / Network / Device</th>
                      <th scope="col" className="px-4 py-2.5">Risk & Signals</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {punchEvents.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-foreground">{p.employee?.fullName || 'Member'}</div>
                          <div className="font-mono text-[10px] text-muted-foreground">
                            {new Date(p.occurredAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div>{p.eventType} · {p.method}</div>
                          <div className="text-[10px] text-muted-foreground">{p.workMode}{p.isOffline ? ' (Offline)' : ''}</div>
                        </td>
                        <td className="px-4 py-2.5 space-x-1">
                          {p.geofenceStatus && <Badge variant="outline" className="text-[10px]">{p.geofenceStatus}</Badge>}
                          {p.networkStatus && <Badge variant="outline" className="text-[10px]">Net: {p.networkStatus}</Badge>}
                          {p.deviceTrustStatus && <Badge variant="outline" className="text-[10px]">Dev: {p.deviceTrustStatus}</Badge>}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge
                            variant={p.riskLevel === 'HIGH' || p.riskLevel === 'CRITICAL' ? 'destructive' : p.riskLevel === 'MEDIUM' ? 'warning' : 'secondary'}
                            className="text-[10px]"
                          >
                            {p.riskLevel || 'LOW'} ({p.riskScore ?? 0})
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {activeTab === 'sources' && openDiscrepancies > 0 && (
        <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-400">
            <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span>
              <strong className="font-mono">{openDiscrepancies}</strong> attendance record(s) have unresolved discrepancies.
            </span>
          </span>
          <Link href="/attendance" className="font-medium underline text-foreground shrink-0">
            Review in Attendance Log
          </Link>
        </div>
      )}

      {activeTab === 'sources' && (loading ? (
        <Card className="p-10 text-center text-xs text-muted-foreground">Loading attendance channels...</Card>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {sources.map((src) => {
              const isUnconfigured = src.status === 'INTEGRATION_NOT_CONFIGURED';
              return (
                <Card key={src.key} className="flex flex-col justify-between">
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="text-sm">{src.label}</CardTitle>
                      <Badge variant={isUnconfigured ? 'secondary' : 'default'} className="text-[10px]">
                        {src.status.replace(/_/g, ' ')}
                      </Badge>
                    </div>
                    <CardDescription className="text-xs">{src.description}</CardDescription>
                  </CardHeader>
                  <CardContent className="pt-0 flex items-center justify-between text-xs border-t border-border mt-2 pt-3">
                    <span className="text-muted-foreground">{windowDays}d telemetry</span>
                    <span className="font-mono font-semibold text-foreground tabular-nums inline-flex items-center gap-1.5">
                      {!isUnconfigured && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" strokeWidth={1.5} />}
                      {src.recordsCount30d}
                    </span>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Office QR Kiosk Terminals */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <QrCode className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>Office QR Attendance Terminals</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Rotating HMAC-SHA256 QR tokens with single-use replay protection.
                  </CardDescription>
                </div>
                {canManage && (
                  <Button size="sm" variant="outline" onClick={() => setQrModalOpen(true)} className="gap-1 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Add Terminal
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-0 divide-y divide-border">
                {qrTerminals.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">No QR terminals configured yet.</div>
                ) : (
                  qrTerminals.map((t) => (
                    <div key={t.id} className="p-4 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="font-semibold text-foreground">{t.name}</div>
                        <div className="text-[11px] font-mono text-muted-foreground">
                          {t.code} · rotates every {t.rotationSeconds}s
                          {t.branch?.name ? ` · ${t.branch.name}` : ''}
                          {t.location?.name ? ` · ${t.location.name}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={t.isActive ? 'default' : 'secondary'} className="text-[10px]">
                          {t.isActive ? 'ACTIVE' : 'PAUSED'}
                        </Badge>
                        {canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleToggleQrTerminal(t)}
                            className="h-7 text-[11px] gap-1"
                            aria-label={`${t.isActive ? 'Pause' : 'Activate'} ${t.name}`}
                          >
                            <Power className="w-3 h-3" /> {t.isActive ? 'Pause' : 'Activate'}
                          </Button>
                        )}
                        {canManage && t.isActive && (
                          <Button size="sm" variant="secondary" onClick={() => setKioskTerminal(t)} className="h-7 text-[11px]">
                            Open Kiosk QR
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            {/* Extensible Biometric / Device Webhook Adapters */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                    <span>External Biometric &amp; Device Adapters</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Authenticated push webhook endpoints for card readers, kiosks, or biometric middleware.
                  </CardDescription>
                </div>
                {canManage && (
                  <Button size="sm" variant="outline" onClick={() => setAdapterModalOpen(true)} className="gap-1 text-xs">
                    <Plus className="w-3.5 h-3.5" /> Register Adapter
                  </Button>
                )}
              </CardHeader>
              <CardContent className="p-0 divide-y divide-border">
                {adapters.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No external device adapters configured.
                  </div>
                ) : (
                  adapters.map((a) => (
                    <div key={a.id} className="p-4 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{a.name}</span>
                        <Badge variant="outline" className="text-[10px]">{a.providerType}</Badge>
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground break-all">
                        POST /api/v1/webhooks/attendance/{activeWorkspaceId}/{a.id}
                      </div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-3">
                        <span>Punches: {a._count?.punchEvents ?? 0}</span>
                        <span>Last sync: {a.lastSyncAt ? new Date(a.lastSyncAt).toLocaleString() : 'Never'}</span>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Employee Biometric / Device Credential Enrollments */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between border-b border-border pb-3">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Fingerprint className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                  <span>Enrolled Employee Device Credentials</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  Real per-employee badge IDs, RFID tokens, and biometric identifiers mapped to device adapters.
                </CardDescription>
              </div>
              {canManage && (
                <Button size="sm" onClick={() => setCredModalOpen(true)} className="gap-1 text-xs">
                  <Plus className="w-3.5 h-3.5" /> Enroll Credential
                </Button>
              )}
            </CardHeader>
            <CardContent className="p-0">
              {credentials.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">No employee device credentials enrolled.</div>
              ) : (
                <div tabIndex={0} role="region" aria-label="Employee device credentials" className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 text-muted-foreground border-b border-border uppercase text-[11px]">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">Employee</th>
                        <th scope="col" className="px-4 py-2.5">Type</th>
                        <th scope="col" className="px-4 py-2.5">External Badge ID</th>
                        <th scope="col" className="px-4 py-2.5">Status</th>
                        {canManage && <th scope="col" className="px-4 py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {credentials.map((c) => (
                        <tr key={c.id}>
                          <td className="px-4 py-2.5 font-medium text-foreground">
                            {c.employee?.fullName || 'Employee'} ({c.employee?.employeeCode})
                          </td>
                          <td className="px-4 py-2.5 font-mono">{c.credentialType}</td>
                          <td className="px-4 py-2.5 font-mono">{c.externalBadgeId}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant={c.status === 'ACTIVE' ? 'default' : 'secondary'} className="text-[10px]">
                              {c.status}
                            </Badge>
                          </td>
                          {canManage && (
                            <td className="px-4 py-2.5 text-right">
                              {c.status === 'ACTIVE' && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-[11px] text-destructive"
                                  onClick={async () => {
                                    if (!activeWorkspaceId) return;
                                    await hrApi.revokeCredential(activeWorkspaceId, c.id);
                                    await loadAll();
                                  }}
                                >
                                  Revoke
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b border-border pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <QrCode className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
                <span>QR Verification Scan History</span>
              </CardTitle>
              <CardDescription className="text-xs">
                Recent single-use QR nonces consumed across active office kiosk terminals (scoped to authorized viewers).
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {qrHistory.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">No QR scans logged yet.</div>
              ) : (
                <div tabIndex={0} role="region" aria-label="QR verification scan history" className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/40 border-b border-border text-muted-foreground text-[11px]">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">Scanned At</th>
                        <th scope="col" className="px-4 py-2.5">Employee</th>
                        <th scope="col" className="px-4 py-2.5">Terminal</th>
                        <th scope="col" className="px-4 py-2.5">Action &amp; Nonce</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {qrHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-muted-foreground">
                            {new Date(h.consumedAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5 font-medium text-foreground">
                            {h.employee?.fullName || [h.employee?.firstName, h.employee?.lastName].filter(Boolean).join(' ') || 'Member'}{' '}
                            {h.employee?.employeeCode ? `(${h.employee.employeeCode})` : ''}
                          </td>
                          <td className="px-4 py-2.5">
                            {h.terminal?.name || h.terminalId}{' '}
                            {h.terminal?.code ? <span className="font-mono text-[10px] text-muted-foreground">({h.terminal.code})</span> : null}
                          </td>
                          <td className="px-4 py-2.5 space-x-1.5">
                            <Badge variant="outline" className="text-[10px]">{h.action}</Badge>
                            <span className="font-mono text-[10px] text-muted-foreground">{h.noncePrefix}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ))}

      {/* Kiosk Live Rotating Token Dialog */}
      <Dialog
        open={Boolean(kioskTerminal)}
        onClose={() => {
          setKioskTerminal(null);
          setIssuedQr(null);
        }}
        title={kioskTerminal ? `QR Kiosk: ${kioskTerminal.name}` : 'QR Kiosk'}
      >
        <div className="space-y-4 text-xs">
          <p className="text-muted-foreground">
            Employees scan or paste this expiring signed token when checking in on-site. Single-use nonces prevent replay.
          </p>
          {issuedQr ? (
            <div className="p-4 rounded-lg border border-border bg-surface space-y-3">
              <div className="flex flex-col items-center gap-2 bg-background p-3 rounded-lg border border-border">
                <QrSvgRenderer value={issuedQr.token} sizePx={220} />
                <div className="w-full max-w-[220px] space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
                    <span>Rotating QR</span>
                    <span>{secondsLeft}s remaining</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full bg-foreground transition-all duration-500"
                      style={{
                        width: `${Math.min(100, Math.round((secondsLeft / Math.max(1, issuedQr.rotationSeconds || 60)) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
              <div className="font-mono text-[10px] break-all text-muted-foreground select-all bg-background p-2 rounded border border-border">
                {issuedQr.token}
              </div>
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Expires: {new Date(issuedQr.expiresAt).toLocaleTimeString()}</span>
                <div className="flex items-center gap-1.5">
                  {kioskTerminal && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1 text-[11px]"
                      onClick={() => void fetchTokenForKiosk(kioskTerminal)}
                    >
                      <RefreshCw className="w-3 h-3" /> Rotate Now
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-[11px]"
                    onClick={() => {
                      navigator.clipboard?.writeText(issuedQr.token);
                      setNotice('QR token copied to clipboard.');
                    }}
                  >
                    <Copy className="w-3 h-3" /> Copy Token
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 text-center text-muted-foreground">Issuing rotating token...</div>
          )}
        </div>
      </Dialog>

      {/* Create QR Terminal Dialog */}
      <Dialog open={qrModalOpen} onClose={() => setQrModalOpen(false)} title="Create Office QR Terminal">
        <form onSubmit={handleCreateQrTerminal} className="space-y-4 text-xs">
          <div>
            <label htmlFor="qr-name" className="block font-medium text-foreground mb-1">Terminal Name</label>
            <Input id="qr-name" required value={qrName} onChange={(e) => setQrName(e.target.value)} placeholder="HQ Front Desk Kiosk" />
          </div>
          <div>
            <label htmlFor="qr-rot" className="block font-medium text-foreground mb-1">Rotation Seconds (15-900)</label>
            <Input id="qr-rot" type="number" min={15} max={900} value={qrRotation} onChange={(e) => setQrRotation(Number(e.target.value))} />
          </div>
          {meta && (meta.branches.length > 0 || meta.locations.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {meta.branches.length > 0 && (
                <div>
                  <label htmlFor="qr-branch" className="block font-medium text-foreground mb-1">Branch Binding (Optional)</label>
                  <select
                    id="qr-branch"
                    value={qrBranchId}
                    onChange={(e) => setQrBranchId(e.target.value)}
                    className="w-full h-9 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
                  >
                    <option value="">Any Workspace Branch</option>
                    {meta.branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {meta.locations.length > 0 && (
                <div>
                  <label htmlFor="qr-location" className="block font-medium text-foreground mb-1">Geofence Location (Optional)</label>
                  <select
                    id="qr-location"
                    value={qrLocationId}
                    onChange={(e) => setQrLocationId(e.target.value)}
                    className="w-full h-9 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
                  >
                    <option value="">Any Geofence Place</option>
                    {meta.locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>{loc.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setQrModalOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Create Terminal</Button>
          </div>
        </form>
      </Dialog>

      {/* Create Adapter Dialog */}
      <Dialog open={adapterModalOpen} onClose={() => setAdapterModalOpen(false)} title="Register Device Webhook Adapter">
        <form onSubmit={handleCreateAdapter} className="space-y-4 text-xs">
          <div>
            <label htmlFor="adapter-name" className="block font-medium text-foreground mb-1">Adapter Name</label>
            <Input id="adapter-name" required value={adapterName} onChange={(e) => setAdapterName(e.target.value)} placeholder="Lobby Biometric Bridge" />
          </div>
          <div>
            <label htmlFor="adapter-type" className="block font-medium text-foreground mb-1">Provider Type</label>
            <select
              id="adapter-type"
              value={adapterProvider}
              onChange={(e) => setAdapterProvider(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="WEBHOOK_PUSH">Signed Webhook Push</option>
              <option value="CSV_BRIDGE">Middleware Bridge</option>
              <option value="GENERIC_REST_POLL">External Sync Connector</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setAdapterModalOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Create Adapter</Button>
          </div>
        </form>
      </Dialog>

      {/* One-time secret dialog */}
      <Dialog open={Boolean(revealedSecret)} onClose={() => setRevealedSecret(null)} title="Save Webhook Secret">
        <div className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            Store this secret securely now — it is sealed encrypted at rest and never shown again. Send it via{' '}
            <code className="font-mono">x-attendance-secret</code> or sign payloads with{' '}
            <code className="font-mono">x-attendance-signature</code>.
          </p>
          <div className="p-2.5 rounded border border-border bg-surface font-mono break-all select-all">
            {revealedSecret?.secret}
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setRevealedSecret(null)}>Done</Button>
          </div>
        </div>
      </Dialog>

      {/* Enroll Credential Dialog */}
      <Dialog open={credModalOpen} onClose={() => setCredModalOpen(false)} title="Enroll Employee Badge / Device ID">
        <form onSubmit={handleEnrollCred} className="space-y-4 text-xs">
          <div>
            <label htmlFor="cred-emp" className="block font-medium text-foreground mb-1">Employee</label>
            <select
              id="cred-emp"
              required
              value={credEmpId}
              onChange={(e) => setCredEmpId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="">Select employee...</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="cred-type" className="block font-medium text-foreground mb-1">Credential Type</label>
            <select
              id="cred-type"
              value={credType}
              onChange={(e) => setCredType(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs text-foreground"
            >
              <option value="BIOMETRIC_BADGE">Biometric Badge</option>
              <option value="RFID_CARD">RFID / Access Card</option>
              <option value="DEVICE_PIN">Device PIN</option>
            </select>
          </div>
          <div>
            <label htmlFor="cred-badge" className="block font-medium text-foreground mb-1">External Badge / Biometric ID</label>
            <Input id="cred-badge" required value={credBadgeId} onChange={(e) => setCredBadgeId(e.target.value)} placeholder="BADGE-1042" />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCredModalOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm">Enroll Credential</Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
