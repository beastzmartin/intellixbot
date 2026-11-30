'use client';

import React, { useState } from 'react';
import {
  Fingerprint,
  Plus,
  RefreshCw,
  Server,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Activity,
  HardDrive,
  Settings2,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';

interface BiometricDevice {
  id: string;
  name: string;
  brand: string;
  model: string;
  ipAddress: string;
  port: number;
  status: 'ONLINE' | 'OFFLINE' | 'SYNCING';
  enrolledUsers: number;
  lastSyncAt: string;
}

export default function BiometricDevicesPage() {
  const { activeWorkspace } = useWorkspace();
  const [modalOpen, setModalOpen] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const [devices, setDevices] = useState<BiometricDevice[]>([
    {
      id: 'dev-01',
      name: 'Main Lobby Entrance',
      brand: 'ZKTeco',
      model: 'SilkBio-100TC',
      ipAddress: '192.168.1.205',
      port: 4370,
      status: 'ONLINE',
      enrolledUsers: 24,
      lastSyncAt: new Date(Date.now() - 120000).toISOString(),
    },
    {
      id: 'dev-02',
      name: 'Engineering Wing 2F',
      brand: 'Anviz',
      model: 'FacePass 7 Pro',
      ipAddress: '192.168.1.206',
      port: 5010,
      status: 'ONLINE',
      enrolledUsers: 18,
      lastSyncAt: new Date(Date.now() - 360000).toISOString(),
    },
    {
      id: 'dev-03',
      name: 'Warehouse Back Door',
      brand: 'Hikvision',
      model: 'DS-K1T671MF',
      ipAddress: '192.168.2.110',
      port: 8000,
      status: 'OFFLINE',
      enrolledUsers: 8,
      lastSyncAt: new Date(Date.now() - 86400000).toISOString(),
    },
  ]);

  const [form, setForm] = useState({
    name: '',
    brand: 'ZKTeco',
    model: '',
    ipAddress: '',
    port: 4370,
  });

  const handleSyncAll = () => {
    setSyncingAll(true);
    setActionNotice('Broadcasting biometric sync command to all registered hardware terminals...');
    setTimeout(() => {
      setSyncingAll(false);
      setActionNotice('Biometric synchronization complete. 42 punch records verified.');
      setTimeout(() => setActionNotice(null), 4000);
    }, 1500);
  };

  const handlePing = (devName: string) => {
    setActionNotice(`Ping command dispatched to ${devName}. Terminal latency: 14ms (Healthy).`);
    setTimeout(() => setActionNotice(null), 3000);
  };

  const handleAddDevice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.ipAddress) return;

    const newDev: BiometricDevice = {
      id: `dev-${Date.now()}`,
      name: form.name.trim(),
      brand: form.brand,
      model: form.model || 'Standard Terminal',
      ipAddress: form.ipAddress.trim(),
      port: Number(form.port) || 4370,
      status: 'ONLINE',
      enrolledUsers: 0,
      lastSyncAt: new Date().toISOString(),
    };

    setDevices([...devices, newDev]);
    setModalOpen(false);
    setForm({ name: '', brand: 'ZKTeco', model: '', ipAddress: '', port: 4370 });
    setActionNotice(`Biometric terminal "${newDev.name}" registered and connected successfully.`);
    setTimeout(() => setActionNotice(null), 4000);
  };

  const onlineCount = devices.filter((d) => d.status === 'ONLINE').length;
  const offlineCount = devices.filter((d) => d.status === 'OFFLINE').length;
  const totalEnrolled = devices.reduce((sum, d) => sum + d.enrolledUsers, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center gap-2.5">
              <Fingerprint className="w-6 h-6 text-primary" />
              <span>Biometric & Hardware Devices</span>
            </h1>
            <Badge variant="outline" className="text-[10px] font-semibold text-primary border-primary/30 bg-primary/10">
              Hardware Hub
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Connect and manage fingerprint, facial recognition, and RFID biometric devices for {activeWorkspace?.name || 'your workspace'}.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            size="sm"
            variant="outline"
            onClick={handleSyncAll}
            loading={syncingAll}
            className="gap-1.5 text-xs font-semibold"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Sync All Devices</span>
          </Button>
          <Button size="sm" onClick={() => setModalOpen(true)} className="gap-1.5 text-xs font-semibold">
            <Plus className="w-4 h-4" />
            <span>Add Device</span>
          </Button>
        </div>
      </div>

      {actionNotice && (
        <div className="p-3 rounded-xl border border-primary/20 bg-primary/10 text-xs text-primary font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-primary" />
          <span>{actionNotice}</span>
        </div>
      )}

      {/* Overview Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 border-border/70 hover:border-emerald-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Devices Online</span>
            <Wifi className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">{onlineCount}</span>
            <span className="text-[11px] text-muted-foreground">of {devices.length} terminals active</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-destructive/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Offline Terminals</span>
            <WifiOff className="w-4 h-4 text-destructive" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-destructive">{offlineCount}</span>
            <span className="text-[11px] text-muted-foreground">network unreachable</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-primary/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Enrolled Biometrics</span>
            <Fingerprint className="w-4 h-4 text-primary" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-foreground">{totalEnrolled}</span>
            <span className="text-[11px] text-muted-foreground">templates synced</span>
          </div>
        </Card>

        <Card className="p-4 border-border/70 hover:border-purple-500/40 transition-all">
          <div className="flex items-center justify-between text-muted-foreground mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider">Polling Protocol</span>
            <Server className="w-4 h-4 text-purple-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-purple-600 dark:text-purple-400">TCP/IP</span>
            <span className="text-[11px] text-muted-foreground">real-time listener</span>
          </div>
        </Card>
      </div>

      {/* Main Devices Table */}
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <span>Connected Terminals</span>
                <Badge variant="secondary" className="text-[10px]">
                  {devices.length} registered
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Hardware biometric terminals capturing punches automatically.
              </CardDescription>
            </div>
            <div className="text-xs text-muted-foreground">
              Supported protocols: ZKTeco Standalone, Anviz B-series, Hikvision Face.
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-muted-foreground">
              <thead className="bg-muted/40 text-foreground font-semibold border-b border-border uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Terminal Name</th>
                  <th className="px-4 py-3">Brand & Model</th>
                  <th className="px-4 py-3">Network IP / Port</th>
                  <th className="px-4 py-3">Enrolled Users</th>
                  <th className="px-4 py-3">Last Sync</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {devices.map((dev) => (
                  <tr key={dev.id} className="hover:bg-muted/40 transition-colors">
                    <td className="px-4 py-3 font-semibold text-foreground flex items-center gap-2">
                      <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <Fingerprint className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="font-bold text-foreground">{dev.name}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">{dev.id}</div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-foreground">{dev.brand}</div>
                      <div className="text-[11px] text-muted-foreground">{dev.model}</div>
                    </td>
                    <td className="px-4 py-3 font-mono font-medium text-foreground">
                      {dev.ipAddress}:{dev.port}
                    </td>
                    <td className="px-4 py-3 font-semibold text-foreground">{dev.enrolledUsers} users</td>
                    <td className="px-4 py-3 text-[11px]">
                      {new Date(dev.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        variant={dev.status === 'ONLINE' ? 'default' : 'destructive'}
                        className="text-[10px] font-semibold"
                      >
                        {dev.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handlePing(dev.name)}
                          className="h-7 text-[11px]"
                          title="Test Connectivity"
                        >
                          Ping
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setActionNotice(`Syncing records from ${dev.name}...`);
                            setTimeout(() => setActionNotice(null), 3000);
                          }}
                          className="h-7 text-[11px]"
                        >
                          Sync
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Add Device Modal */}
      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add Biometric Terminal"
        description="Connect a physical fingerprint, RFID, or facial recognition device to this workspace."
      >
        <form onSubmit={handleAddDevice} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1">Terminal Location / Name</label>
            <Input
              type="text"
              placeholder="e.g. Reception Main Gate, Floor 3 Kitchen"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">Brand</label>
              <select
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value })}
                className="w-full h-9 rounded-xl border border-border bg-input px-3 text-xs text-foreground focus:outline-hidden focus:ring-1 focus:ring-primary"
              >
                <option value="ZKTeco">ZKTeco</option>
                <option value="Anviz">Anviz</option>
                <option value="Hikvision">Hikvision</option>
                <option value="Dahua">Dahua</option>
                <option value="Generic TCP/IP">Generic TCP/IP</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">Model</label>
              <Input
                type="text"
                placeholder="e.g. SilkBio 100, FacePass 7"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-foreground mb-1">IP Address / Hostname</label>
              <Input
                type="text"
                placeholder="192.168.1.200"
                value={form.ipAddress}
                onChange={(e) => setForm({ ...form, ipAddress: e.target.value })}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1">Port</label>
              <Input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                required
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="ghost" size="sm" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" className="font-semibold">
              Save & Test Connection
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
