'use client';

import React, { useState, useEffect } from 'react';
import { CalendarClock, Share2, Copy, Check, LayoutDashboard, Send } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { ReportDefinition, ReportSchedule, reportsApi } from '@/lib/api/reports.api';
import { dashboardsApi, Dashboard } from '@/lib/api/dashboards.api';
import { apiClient } from '@/lib/api/client';

export function ShareReportModal({
  isOpen,
  onClose,
  workspaceId,
  report,
  employees,
  onShared,
}: {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  report: ReportDefinition | null;
  employees: Array<{ id: string; displayName: string; email?: string | null }>;
  onShared: (updated: ReportDefinition) => void;
}) {
  const [visibility, setVisibility] = useState<'PRIVATE' | 'WORKSPACE' | 'SHARED'>('SHARED');
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!report) return;
    setVisibility((report.visibility as any) || 'SHARED');
    setSelectedUsers(report.sharedWithUserIds || []);
    setShareUrl(report.shareToken ? `${window.location.origin}/reports?shared=${report.shareToken}` : null);
  }, [report]);

  const handleSaveShare = async (generateLink = false) => {
    if (!report) return;
    try {
      setSaving(true);
      const updated = await reportsApi.shareReport(workspaceId, report.id, {
        visibility,
        sharedWithUserIds: selectedUsers,
        generateShareLink: generateLink || Boolean(shareUrl),
      });
      if (updated.shareUrl || updated.shareToken) {
        const path = updated.shareUrl || `/reports?shared=${updated.shareToken}`;
        setShareUrl(`${window.location.origin}${path}`);
      }
      onShared(updated);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Share Report: ${report?.name || ''}`}
      description="Control access permissions and generate permission-verified workspace links."
    >
      <div className="p-6 space-y-4 text-xs">
        <div>
          <label className="font-semibold block mb-1">Visibility Scope</label>
          <select
            value={visibility}
            onChange={(e) => setVisibility(e.target.value as any)}
            className="w-full h-9 rounded-lg border border-border bg-input px-3 text-xs"
          >
            <option value="WORKSPACE">Workspace Members (Respecting RBAC Scope)</option>
            <option value="SHARED">Authorized Recipients Only</option>
            <option value="PRIVATE">Private (Owner Only)</option>
          </select>
        </div>

        {visibility === 'SHARED' && (
          <div className="space-y-1.5">
            <label className="font-semibold block">Authorized Workspace Recipients</label>
            <div className="max-h-36 overflow-y-auto p-2.5 rounded-lg border border-border bg-muted/20 space-y-1.5">
              {employees.map((emp) => (
                <label key={emp.id} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedUsers.includes(emp.id)}
                    onChange={() =>
                      setSelectedUsers((prev) =>
                        prev.includes(emp.id) ? prev.filter((id) => id !== emp.id) : [...prev, emp.id],
                      )
                    }
                  />
                  <span>{emp.displayName}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {shareUrl && (
          <div className="p-2.5 rounded-lg border border-primary/25 bg-primary/5 flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[11px]">{shareUrl}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[11px] shrink-0 gap-1"
              onClick={() => {
                navigator.clipboard.writeText(shareUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={saving}
            onClick={() => handleSaveShare(true)}
            className="gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5" /> Generate Secure Link
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              Close
            </Button>
            <Button type="button" size="sm" isLoading={saving} onClick={() => handleSaveShare(false)}>
              Save Sharing Settings
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

export function ScheduleReportModal({
  isOpen,
  onClose,
  workspaceId,
  report,
  employees,
  onScheduleSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  report: ReportDefinition | null;
  employees: Array<{ id: string; displayName: string; email?: string | null }>;
  onScheduleSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [frequency, setFrequency] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [dayOfWeek, setDayOfWeek] = useState(1);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [hour, setHour] = useState(9);
  const [minute, setMinute] = useState(0);
  const [format, setFormat] = useState<'PDF' | 'XLSX' | 'CSV'>('PDF');
  const [channels, setChannels] = useState<string[]>(['IN_APP', 'EMAIL']);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [customRecipient, setCustomRecipient] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen || !report) return;
    setName(`${report.name} Digest`);
    setFrequency('WEEKLY');
    setFormat('PDF');
    setChannels(['IN_APP', 'EMAIL']);
    setRecipients(employees.slice(0, 1).map((e) => e.id));
  }, [isOpen, report]);

  const toggleChannel = (ch: string) => {
    setChannels((prev) => (prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!report) return;
    const allRecipients = [...recipients];
    if (customRecipient.trim()) allRecipients.push(customRecipient.trim());
    try {
      setSaving(true);
      await reportsApi.createSchedule(workspaceId, report.id, {
        name: name.trim() || `${report.name} Schedule`,
        frequency,
        dayOfWeek: frequency === 'WEEKLY' ? dayOfWeek : undefined,
        dayOfMonth: frequency === 'MONTHLY' ? dayOfMonth : undefined,
        hour,
        minute,
        format,
        channels: channels.length > 0 ? channels : ['IN_APP'],
        recipients: allRecipients,
      });
      onScheduleSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Schedule Report Delivery`}
      description={report ? `Automate recurring delivery for "${report.name}"` : undefined}
    >
      <form onSubmit={handleCreate} className="p-6 space-y-4 text-xs">
        <div>
          <label className="font-semibold block mb-1">Schedule Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-9 rounded-lg border border-border bg-input px-3"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-semibold block mb-1">Frequency</label>
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as any)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3"
            >
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Attachment Format</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as any)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3"
            >
              <option value="PDF">PDF Document (.pdf)</option>
              <option value="XLSX">Excel Workbook (.xlsx)</option>
              <option value="CSV">CSV Spreadsheet (.csv)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {frequency === 'WEEKLY' && (
            <div>
              <label className="font-semibold block mb-1">Day of Week</label>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                className="w-full h-9 rounded-lg border border-border bg-input px-2"
              >
                <option value={1}>Monday</option>
                <option value={2}>Tuesday</option>
                <option value={3}>Wednesday</option>
                <option value={4}>Thursday</option>
                <option value={5}>Friday</option>
                <option value={6}>Saturday</option>
                <option value={0}>Sunday</option>
              </select>
            </div>
          )}
          {frequency === 'MONTHLY' && (
            <div>
              <label className="font-semibold block mb-1">Day of Month</label>
              <input
                type="number"
                min={1}
                max={28}
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(Number(e.target.value))}
                className="w-full h-9 rounded-lg border border-border bg-input px-2.5"
              />
            </div>
          )}
          <div>
            <label className="font-semibold block mb-1">Hour (24h)</label>
            <input
              type="number"
              min={0}
              max={23}
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Minute</label>
            <input
              type="number"
              min={0}
              max={59}
              value={minute}
              onChange={(e) => setMinute(Number(e.target.value))}
              className="w-full h-9 rounded-lg border border-border bg-input px-2.5"
            />
          </div>
        </div>

        <div>
          <label className="font-semibold block mb-1">Delivery Channels</label>
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'IN_APP', label: 'In-App Notification' },
              { id: 'EMAIL', label: 'Email Integration' },
              { id: 'WHATSAPP', label: 'WhatsApp (IntellixAPI)' },
            ].map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => toggleChannel(ch.id)}
                className={`px-3 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                  channels.includes(ch.id)
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card border-border text-muted-foreground'
                }`}
              >
                {ch.label}
              </button>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground mt-1">
            Email &amp; WhatsApp require configured server integration templates; unconfigured channels log clean status errors without failing In-App delivery.
          </p>
        </div>

        <div>
          <label className="font-semibold block mb-1">Recipients</label>
          <div className="max-h-28 overflow-y-auto p-2 rounded-lg border border-border bg-muted/20 space-y-1 mb-2">
            {employees.map((emp) => (
              <label key={emp.id} className="flex items-center gap-2 cursor-pointer text-[11px]">
                <input
                  type="checkbox"
                  checked={recipients.includes(emp.id)}
                  onChange={() =>
                    setRecipients((prev) =>
                      prev.includes(emp.id) ? prev.filter((id) => id !== emp.id) : [...prev, emp.id],
                    )
                  }
                />
                <span>{emp.displayName}</span>
              </label>
            ))}
          </div>
          <input
            type="text"
            value={customRecipient}
            onChange={(e) => setCustomRecipient(e.target.value)}
            placeholder="Optional extra email or WhatsApp mobile (+91...)"
            className="w-full h-8 rounded-lg border border-border bg-input px-2.5 text-xs"
          />
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" size="sm" isLoading={saving} className="gap-1.5">
            <CalendarClock className="w-3.5 h-3.5" /> Create Schedule
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function PinToDashboardModal({
  isOpen,
  onClose,
  workspaceId,
  reportTitle,
  reportType,
}: {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  reportTitle: string;
  reportType: string;
}) {
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [selectedDashId, setSelectedDashId] = useState('');
  const [pinning, setPinning] = useState(false);

  useEffect(() => {
    if (!isOpen || !workspaceId) return;
    dashboardsApi
      .listDashboards(workspaceId)
      .then((list) => {
        setDashboards(list || []);
        if (list?.length) setSelectedDashId(list[0].id);
      })
      .catch(() => setDashboards([]));
  }, [isOpen, workspaceId]);

  const handlePin = async () => {
    if (!selectedDashId) return;
    try {
      setPinning(true);
      await apiClient(`/dashboards/${selectedDashId}/widgets`, {
        method: 'POST',
        body: JSON.stringify({
          widgetType: reportType === 'EMPLOYEE' ? 'WORKLOAD_SUMMARY' : 'KPI_CARD',
          title: reportTitle,
          queryConfig: { source: 'REPORTS', reportType },
        }),
      });
      onClose();
    } finally {
      setPinning(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Pin Analytics to Dashboard"
      description="Embed this live metric card directly into an executive workspace dashboard."
    >
      <div className="p-6 space-y-4 text-xs">
        {dashboards.length === 0 ? (
          <p className="text-muted-foreground">
            No custom dashboards found yet. Visit <strong>/dashboards</strong> to create your first dashboard board.
          </p>
        ) : (
          <div>
            <label className="font-semibold block mb-1">Target Dashboard</label>
            <select
              value={selectedDashId}
              onChange={(e) => setSelectedDashId(e.target.value)}
              className="w-full h-9 rounded-lg border border-border bg-input px-3"
            >
              {dashboards.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-3 border-t border-border">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          {dashboards.length > 0 && (
            <Button type="button" size="sm" isLoading={pinning} onClick={handlePin} className="gap-1.5">
              <LayoutDashboard className="w-3.5 h-3.5" /> Pin Widget
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
