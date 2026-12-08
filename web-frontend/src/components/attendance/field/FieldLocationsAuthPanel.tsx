'use client';

import React, { useRef, useState } from 'react';
import { Check, MapPin, Plus, ShieldCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  FieldLocationAuthorizationItem,
  FieldWorkLocationItem,
  hrApi,
} from '@/lib/api/hr.api';

const SITE_KIND_LABELS: Record<string, string> = {
  HEAD_OFFICE: 'Head office',
  OFFICE: 'Office',
  BRANCH: 'Branch',
  WAREHOUSE: 'Warehouse',
  CLIENT_SITE: 'Client site',
  PROJECT_SITE: 'Project site',
  CONSTRUCTION_SITE: 'Construction site',
  SERVICE_LOCATION: 'Service location',
  RETAIL_OUTLET: 'Retail outlet',
  REMOTE_AUTHORIZED: 'Authorized remote zone',
  OTHER: 'Other',
};

interface Props {
  workspaceId: string;
  locations: FieldWorkLocationItem[];
  authorizations: FieldLocationAuthorizationItem[];
  employees: Array<{ id: string; fullName: string; employeeCode: string }>;
  canManage: boolean;
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: { type: 'ok' | 'error'; text: string }) => void;
}

export function FieldLocationsAuthPanel({
  workspaceId,
  locations,
  authorizations,
  employees,
  canManage,
  canApprove,
  onRefresh,
  onNotify,
}: Props) {
  const locDialogRef = useRef<HTMLDialogElement>(null);
  const authDialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [locForm, setLocForm] = useState({
    name: '',
    kind: 'CLIENT_SITE',
    referenceCode: '',
    address: '',
    latitude: '12.9716',
    longitude: '77.5946',
    radiusMeters: '150',
    geofenceEnabled: true,
    isRemoteAuthorized: false,
  });

  const [authForm, setAuthForm] = useState({
    employeeId: '',
    label: '',
    authorizationType: 'TEMPORARY_SITE',
    latitude: '12.9716',
    longitude: '77.5946',
    radiusMeters: '180',
    validFrom: new Date().toISOString().slice(0, 16),
    validTo: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 16),
    dailyWindowStart: '08:00',
    dailyWindowEnd: '20:00',
    reason: '',
    activateImmediately: false,
  });

  const submitLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('CREATE_LOC');
    try {
      await hrApi.createFieldLocation(workspaceId, {
        name: locForm.name.trim(),
        kind: locForm.kind,
        referenceCode: locForm.referenceCode.trim() || null,
        address: locForm.address.trim() || null,
        shape: 'CIRCLE',
        latitude: Number(locForm.latitude),
        longitude: Number(locForm.longitude),
        radiusMeters: Number(locForm.radiusMeters) || 150,
        geofenceEnabled: locForm.geofenceEnabled,
        isRemoteAuthorized: locForm.isRemoteAuthorized,
      });
      locDialogRef.current?.close();
      setLocForm((f) => ({ ...f, name: '', referenceCode: '', address: '' }));
      onNotify({ type: 'ok', text: 'Work location saved.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Failed to save work location.' });
    } finally {
      setBusy(null);
    }
  };

  const submitAuthorization = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('CREATE_AUTH');
    try {
      await hrApi.createFieldAuthorization(workspaceId, {
        employeeId: authForm.employeeId || undefined,
        label: authForm.label.trim(),
        authorizationType: authForm.authorizationType,
        latitude: Number(authForm.latitude),
        longitude: Number(authForm.longitude),
        radiusMeters: Number(authForm.radiusMeters) || 180,
        validFrom: new Date(authForm.validFrom).toISOString(),
        validTo: new Date(authForm.validTo).toISOString(),
        dailyWindowStart: authForm.dailyWindowStart || null,
        dailyWindowEnd: authForm.dailyWindowEnd || null,
        reason: authForm.reason.trim() || undefined,
        activateImmediately: authForm.activateImmediately,
      });
      authDialogRef.current?.close();
      setAuthForm((f) => ({ ...f, label: '', reason: '' }));
      onNotify({ type: 'ok', text: 'Temporary geofence authorization submitted.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Could not submit temporary authorization.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDecide = async (authId: string, decision: 'APPROVE' | 'REJECT') => {
    setBusy(`DECIDE:${authId}`);
    try {
      await hrApi.decideFieldAuthorization(
        workspaceId,
        authId,
        decision,
        decision === 'APPROVE' ? 'Approved by supervisor' : 'Rejected during field review',
      );
      onNotify({ type: 'ok', text: decision === 'APPROVE' ? 'Temporary site approved.' : 'Temporary site rejected.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Decision failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (authId: string) => {
    setBusy(`REVOKE:${authId}`);
    try {
      await hrApi.revokeFieldAuthorization(workspaceId, authId, 'Revoked via Field Operations');
      onNotify({ type: 'ok', text: 'Temporary authorization revoked immediately.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Revoke failed.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-primary" aria-hidden />
              Authorized Work Locations &amp; Geofences ({locations.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Fixed branches, client sites, warehouses, and project zones reused across attendance verification and tasks.
            </p>
          </div>
          {canManage && (
            <Button size="sm" onClick={() => locDialogRef.current?.showModal()}>
              <Plus className="w-3.5 h-3.5" aria-hidden />
              Add work location
            </Button>
          )}
        </div>

        <div role="region" aria-label="Authorized work locations table" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">Workspace work locations and geofence statuses</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Location</th>
                <th scope="col" className="py-2 pr-3 font-medium">Type</th>
                <th scope="col" className="py-2 pr-3 font-medium">Code</th>
                <th scope="col" className="py-2 pr-3 font-medium">Geofence</th>
                <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                {canManage && <th scope="col" className="py-2 font-medium text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {locations.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 6 : 5} className="py-6 text-center text-muted-foreground">
                    No authorized work locations configured yet.
                  </td>
                </tr>
              ) : (
                locations.map((loc) => (
                  <tr key={loc.id} className="hover:bg-muted/20">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-foreground">{loc.name}</p>
                      {loc.address && <p className="text-[11px] text-muted-foreground">{loc.address}</p>}
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">
                      {SITE_KIND_LABELS[loc.kind] || loc.kind}
                      {loc.isRemoteAuthorized && <span className="ml-1 text-[11px]">(Private coords guarded)</span>}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{loc.referenceCode || '—'}</td>
                    <td className="py-2.5 pr-3">
                      {loc.geofenceEnabled ? `${Math.round(loc.radiusMeters)}m (${loc.shape.toLowerCase()})` : 'Off'}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={loc.status === 'ACTIVE' ? 'default' : 'outline'}>{loc.status}</Badge>
                    </td>
                    {canManage && (
                      <td className="py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === `TOG:${loc.id}`}
                          onClick={async () => {
                            setBusy(`TOG:${loc.id}`);
                            try {
                              await hrApi.updateFieldLocation(workspaceId, loc.id, {
                                status: loc.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                                version: loc.version,
                              });
                              await onRefresh();
                            } finally {
                              setBusy(null);
                            }
                          }}
                        >
                          {loc.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-primary" aria-hidden />
              Temporary &amp; Project Geofence Authorizations ({authorizations.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Time-bounded site permissions. Employee requests remain pending supervisor approval until explicitly authorized.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => authDialogRef.current?.showModal()}>
            <Plus className="w-3.5 h-3.5" aria-hidden />
            Request temp authorization
          </Button>
        </div>

        <div role="region" aria-label="Temporary geofence authorizations" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">Temporary field location authorizations and approval status</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Label</th>
                <th scope="col" className="py-2 pr-3 font-medium">Employee</th>
                <th scope="col" className="py-2 pr-3 font-medium">Window</th>
                <th scope="col" className="py-2 pr-3 font-medium">Radius</th>
                <th scope="col" className="py-2 pr-3 font-medium">Status</th>
                <th scope="col" className="py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {authorizations.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-muted-foreground">
                    No temporary location authorizations yet.
                  </td>
                </tr>
              ) : (
                authorizations.map((a) => (
                  <tr key={a.id} className="hover:bg-muted/20">
                    <td className="py-2.5 pr-3">
                      <p className="font-medium text-foreground">{a.label}</p>
                      {a.reason && <p className="text-[11px] text-muted-foreground">{a.reason}</p>}
                    </td>
                    <td className="py-2.5 pr-3">{a.employee?.fullName || 'Workspace'}</td>
                    <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">
                      <div>{new Date(a.validFrom).toLocaleString()} – {new Date(a.validTo).toLocaleString()}</div>
                      {a.dailyWindowStart && a.dailyWindowEnd && (
                        <div>Daily {a.dailyWindowStart}–{a.dailyWindowEnd}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">{Math.round(a.radiusMeters)} m</td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={a.status === 'ACTIVE' ? 'default' : a.status === 'PENDING_APPROVAL' ? 'secondary' : 'outline'}>
                        {a.status.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="py-2.5 text-right space-x-1">
                      {a.status === 'PENDING_APPROVAL' && (canApprove || canManage) && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === `DECIDE:${a.id}`}
                            onClick={() => void handleDecide(a.id, 'APPROVE')}
                          >
                            <Check className="w-3 h-3" aria-hidden /> Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={busy === `DECIDE:${a.id}`}
                            onClick={() => void handleDecide(a.id, 'REJECT')}
                          >
                            <X className="w-3 h-3" aria-hidden /> Reject
                          </Button>
                        </>
                      )}
                      {a.status === 'ACTIVE' && canManage && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy === `REVOKE:${a.id}`}
                          onClick={() => void handleRevoke(a.id)}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <dialog
        ref={locDialogRef}
        aria-labelledby="create-field-loc-title"
        className="rounded-xl border border-border bg-card p-5 text-foreground shadow-lg w-full max-w-md backdrop:bg-black/50"
      >
        <form onSubmit={submitLocation} className="space-y-3 text-xs">
          <h3 id="create-field-loc-title" className="text-sm font-semibold">Create work location</h3>
          <div>
            <label htmlFor="fl-name" className="block font-medium mb-1">Location name</label>
            <Input id="fl-name" required value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} placeholder="Client Wharf Site B" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fl-kind" className="block font-medium mb-1">Kind</label>
              <select
                id="fl-kind"
                value={locForm.kind}
                onChange={(e) => setLocForm({ ...locForm, kind: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                {Object.entries(SITE_KIND_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>{label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fl-code" className="block font-medium mb-1">Reference code</label>
              <Input id="fl-code" value={locForm.referenceCode} onChange={(e) => setLocForm({ ...locForm, referenceCode: e.target.value })} placeholder="SITE-04" />
            </div>
          </div>
          <div>
            <label htmlFor="fl-addr" className="block font-medium mb-1">Address</label>
            <Input id="fl-addr" value={locForm.address} onChange={(e) => setLocForm({ ...locForm, address: e.target.value })} placeholder="Street / industrial park" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="fl-lat" className="block font-medium mb-1">Latitude</label>
              <Input id="fl-lat" type="number" step="any" required value={locForm.latitude} onChange={(e) => setLocForm({ ...locForm, latitude: e.target.value })} />
            </div>
            <div>
              <label htmlFor="fl-lng" className="block font-medium mb-1">Longitude</label>
              <Input id="fl-lng" type="number" step="any" required value={locForm.longitude} onChange={(e) => setLocForm({ ...locForm, longitude: e.target.value })} />
            </div>
            <div>
              <label htmlFor="fl-rad" className="block font-medium mb-1">Radius (m)</label>
              <Input id="fl-rad" type="number" min={20} max={50000} required value={locForm.radiusMeters} onChange={(e) => setLocForm({ ...locForm, radiusMeters: e.target.value })} />
            </div>
          </div>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={locForm.geofenceEnabled} onChange={(e) => setLocForm({ ...locForm, geofenceEnabled: e.target.checked })} />
            Enable attendance geofence verification
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => locDialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={busy === 'CREATE_LOC'}>Save location</Button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={authDialogRef}
        aria-labelledby="create-temp-auth-title"
        className="rounded-xl border border-border bg-card p-5 text-foreground shadow-lg w-full max-w-md backdrop:bg-black/50"
      >
        <form onSubmit={submitAuthorization} className="space-y-3 text-xs">
          <h3 id="create-temp-auth-title" className="text-sm font-semibold">Request temporary geofence authorization</h3>
          {employees.length > 0 && (
            <div>
              <label htmlFor="ta-emp" className="block font-medium mb-1">Employee (optional for self)</label>
              <select
                id="ta-emp"
                value={authForm.employeeId}
                onChange={(e) => setAuthForm({ ...authForm, employeeId: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">Myself</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ta-label" className="block font-medium mb-1">Site label</label>
              <Input id="ta-label" required value={authForm.label} onChange={(e) => setAuthForm({ ...authForm, label: e.target.value })} placeholder="Customer Site Audit" />
            </div>
            <div>
              <label htmlFor="ta-type" className="block font-medium mb-1">Type</label>
              <select
                id="ta-type"
                value={authForm.authorizationType}
                onChange={(e) => setAuthForm({ ...authForm, authorizationType: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="TEMPORARY_SITE">Temporary site</option>
                <option value="PROJECT_SITE">Project site</option>
                <option value="SCHEDULED_ACCESS">Scheduled access</option>
                <option value="EMERGENCY_EXCEPTION">Emergency exception</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="ta-lat" className="block font-medium mb-1">Latitude</label>
              <Input id="ta-lat" type="number" step="any" required value={authForm.latitude} onChange={(e) => setAuthForm({ ...authForm, latitude: e.target.value })} />
            </div>
            <div>
              <label htmlFor="ta-lng" className="block font-medium mb-1">Longitude</label>
              <Input id="ta-lng" type="number" step="any" required value={authForm.longitude} onChange={(e) => setAuthForm({ ...authForm, longitude: e.target.value })} />
            </div>
            <div>
              <label htmlFor="ta-rad" className="block font-medium mb-1">Radius (m)</label>
              <Input id="ta-rad" type="number" min={20} max={50000} required value={authForm.radiusMeters} onChange={(e) => setAuthForm({ ...authForm, radiusMeters: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ta-from" className="block font-medium mb-1">Valid from</label>
              <Input id="ta-from" type="datetime-local" required value={authForm.validFrom} onChange={(e) => setAuthForm({ ...authForm, validFrom: e.target.value })} />
            </div>
            <div>
              <label htmlFor="ta-to" className="block font-medium mb-1">Valid to</label>
              <Input id="ta-to" type="datetime-local" required value={authForm.validTo} onChange={(e) => setAuthForm({ ...authForm, validTo: e.target.value })} />
            </div>
          </div>
          <div>
            <label htmlFor="ta-reason" className="block font-medium mb-1">Reason / work reference</label>
            <Input id="ta-reason" required value={authForm.reason} onChange={(e) => setAuthForm({ ...authForm, reason: e.target.value })} placeholder="On-site hardware commissioning" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => authDialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={busy === 'CREATE_AUTH'}>Submit request</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
