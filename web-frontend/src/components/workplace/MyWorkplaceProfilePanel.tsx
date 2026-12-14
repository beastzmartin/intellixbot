'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Lock, Save, Send, UserCheck } from 'lucide-react';
import { myWorkplaceApi } from '@/lib/api/my-workplace.api';
import { Button } from '@/components/ui/Button';

export function MyWorkplaceProfilePanel({ workspaceId }: { workspaceId: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  // Permitted self-edit fields
  const [phoneNumber, setPhoneNumber] = useState('');
  const [alternatePhone, setAlternatePhone] = useState('');
  const [personalEmail, setPersonalEmail] = useState('');
  const [workLocation, setWorkLocation] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');

  // Restricted correction request
  const [corrSection, setCorrSection] = useState<'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'TAX'>('EMPLOYMENT');
  const [corrField, setCorrField] = useState('');
  const [corrValue, setCorrValue] = useState('');
  const [corrReason, setCorrReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await myWorkplaceApi.getProfile(workspaceId);
      setData(res);
      const p = res.profile || {};
      setPhoneNumber(p.phoneNumber || '');
      setAlternatePhone(p.alternatePhone || '');
      setPersonalEmail(p.personalEmail || '');
      setWorkLocation(p.workLocation || '');
      setCurrentAddress(p.personalInfo?.currentAddress || '');
      const firstEmg = Array.isArray(p.emergencyContacts) ? p.emergencyContacts[0] : null;
      setEmergencyName(firstEmg?.name || '');
      setEmergencyPhone(firstEmg?.phone || '');
    } catch (e: any) {
      setError(e?.message || 'Unable to load your employee profile.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelfUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.updateProfile(workspaceId, {
        phoneNumber,
        alternatePhone,
        personalEmail,
        workLocation,
        personalInfo: { currentAddress },
        ...(emergencyName.trim() || emergencyPhone.trim()
          ? { emergencyContacts: [{ name: emergencyName.trim(), phone: emergencyPhone.trim(), relation: 'Primary' }] }
          : {}),
      });
      setNotice('Personal profile fields updated.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to update profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!corrField.trim() || !corrValue.trim() || !corrReason.trim()) {
      setError('Specify field name, requested value, and reason.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await myWorkplaceApi.submitProfileCorrection(workspaceId, {
        section: corrSection,
        requestedChanges: { [corrField.trim()]: corrValue.trim() },
        reason: corrReason.trim(),
      });
      setCorrField('');
      setCorrValue('');
      setCorrReason('');
      setNotice('Correction request submitted to HR / approver.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to submit correction request.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">Loading your employee profile...</div>;
  }

  if (error && !data) {
    return <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-600">{error}</div>;
  }

  const p = data?.profile;
  if (!p) return null;

  return (
    <div className="space-y-6">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-600">
          {error}
        </div>
      )}

      {/* Read-Only Organizational & Employment Record */}
      <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <UserCheck className="h-4 w-4 text-primary" />
            Employment Overview
          </h3>
          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            <Lock className="h-3 w-3" /> Non-confidential personal view
          </span>
        </div>
        <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Full Name</dt>
            <dd className="mt-0.5 font-medium text-foreground">{p.fullName}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Employee Code</dt>
            <dd className="mt-0.5 font-medium text-foreground">{p.employeeCode}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Designation</dt>
            <dd className="mt-0.5 font-medium text-foreground">{p.designationRef?.name || p.designation || '—'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Department</dt>
            <dd className="mt-0.5 font-medium text-foreground">{p.department?.name || '—'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Branch / Legal Entity</dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {[p.branch?.name, p.legalEntity?.name].filter(Boolean).join(' · ') || '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Joining Date</dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {p.joiningDate ? String(p.joiningDate).slice(0, 10) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Work Email</dt>
            <dd className="mt-0.5 font-medium text-foreground">{p.workEmail || p.email || '—'}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Employment Type / Mode</dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {[p.employmentType, p.workMode].filter(Boolean).join(' · ')}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Reporting Manager</dt>
            <dd className="mt-0.5 font-medium text-foreground">
              {p.primaryManagerEmployee?.fullName || '—'}
            </dd>
          </div>
        </dl>
      </section>

      {/* Permitted Self-Edit Form */}
      {data?.canSelfEdit && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <h3 className="text-sm font-semibold text-foreground">Edit Personal & Emergency Details</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Update permitted contact information directly. Locked employment or bank records require a correction request below.
          </p>
          <form onSubmit={handleSelfUpdate} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="mw-phone" className="block text-xs font-medium text-foreground">Primary Phone</label>
              <input
                id="mw-phone"
                name="phoneNumber"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-alt-phone" className="block text-xs font-medium text-foreground">Alternate Phone</label>
              <input
                id="mw-alt-phone"
                name="alternatePhone"
                value={alternatePhone}
                onChange={(e) => setAlternatePhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-personal-email" className="block text-xs font-medium text-foreground">Personal Email</label>
              <input
                id="mw-personal-email"
                name="personalEmail"
                type="email"
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-work-location" className="block text-xs font-medium text-foreground">Work Location</label>
              <input
                id="mw-work-location"
                name="workLocation"
                value={workLocation}
                onChange={(e) => setWorkLocation(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="mw-address" className="block text-xs font-medium text-foreground">Current Address</label>
              <input
                id="mw-address"
                name="currentAddress"
                value={currentAddress}
                onChange={(e) => setCurrentAddress(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-emg-name" className="block text-xs font-medium text-foreground">Emergency Contact Name</label>
              <input
                id="mw-emg-name"
                name="emergencyName"
                value={emergencyName}
                onChange={(e) => setEmergencyName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-emg-phone" className="block text-xs font-medium text-foreground">Emergency Contact Phone</label>
              <input
                id="mw-emg-phone"
                name="emergencyPhone"
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" size="sm" loading={busy}>
                <Save className="mr-1.5 h-3.5 w-3.5" />
                Save Changes
              </Button>
            </div>
          </form>
        </section>
      )}

      {/* Restricted Field Correction Requests */}
      {data?.canRequestCorrection && (
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-foreground">Request Profile Data Correction</h3>
          <form onSubmit={handleSubmitCorrection} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="mw-corr-sec" className="block text-xs font-medium text-foreground">Section</label>
              <select
                id="mw-corr-sec"
                value={corrSection}
                onChange={(e) => setCorrSection(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              >
                <option value="EMPLOYMENT">Employment</option>
                <option value="PERSONAL">Personal Info</option>
                <option value="BANK">Bank Account (Sealed)</option>
                <option value="TAX">Tax Regime / PAN</option>
              </select>
            </div>
            <div>
              <label htmlFor="mw-corr-field" className="block text-xs font-medium text-foreground">Field</label>
              <input
                id="mw-corr-field"
                value={corrField}
                onChange={(e) => setCorrField(e.target.value)}
                placeholder="e.g. bankAccountNumber or legalName"
                required
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="mw-corr-val" className="block text-xs font-medium text-foreground">Requested Value</label>
              <input
                id="mw-corr-val"
                value={corrValue}
                onChange={(e) => setCorrValue(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="mw-corr-reason" className="block text-xs font-medium text-foreground">Reason</label>
              <input
                id="mw-corr-reason"
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" size="sm" variant="secondary" loading={busy}>
                <Send className="mr-1.5 h-3.5 w-3.5" />
                Submit Correction Request
              </Button>
            </div>
          </form>

          {Array.isArray(data?.correctionRequests) && data.correctionRequests.length > 0 && (
            <div className="pt-2 space-y-2">
              <h4 className="text-xs font-semibold text-muted-foreground">My Correction Requests</h4>
              <div className="divide-y divide-border rounded-xl border border-border">
                {data.correctionRequests.map((c: any) => (
                  <div key={c.id} className="flex items-center justify-between px-3 py-2 text-xs">
                    <div>
                      <span className="font-medium text-foreground">{c.requestNumber}</span>
                      <span className="ml-2 text-muted-foreground">{c.section} · {c.reason}</span>
                    </div>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium">{c.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
