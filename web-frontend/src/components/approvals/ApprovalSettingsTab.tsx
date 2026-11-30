'use client';

import React, { useState } from 'react';
import {
  Settings,
  Shield,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Save,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ApprovalSettings, approvalsApi } from '@/lib/api/approvals.api';

interface ApprovalSettingsTabProps {
  settings: ApprovalSettings | null;
  loading: boolean;
  workspaceId: string;
  onRefresh: () => void;
}

export function ApprovalSettingsTab({
  settings,
  loading,
  workspaceId,
  onRefresh,
}: ApprovalSettingsTabProps) {
  const [enabled, setEnabled] = useState(settings?.enabled ?? true);
  const [allowSelfApproval, setAllowSelfApproval] = useState(settings?.allowSelfApproval ?? false);
  const [allowDelegation, setAllowDelegation] = useState(settings?.allowDelegation ?? true);
  const [allowWithdrawal, setAllowWithdrawal] = useState(settings?.allowWithdrawal ?? true);
  const [allowBulkApproval, setAllowBulkApproval] = useState(settings?.allowBulkApproval ?? true);
  const [defaultDeadlineHours, setDefaultDeadlineHours] = useState(settings?.defaultDeadlineHours ?? 48);
  const [requireTaskProof, setRequireTaskProof] = useState(settings?.requireTaskProof ?? false);
  const [requireTaskChecklist, setRequireTaskChecklist] = useState(settings?.requireTaskChecklist ?? false);
  const [reminderFrequencyHours, setReminderFrequencyHours] = useState(settings?.reminderFrequencyHours ?? 24);
  const [escalationHours, setEscalationHours] = useState(settings?.escalationHours ?? 48);

  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      await approvalsApi.updateSettings(workspaceId, {
        enabled,
        allowSelfApproval,
        allowDelegation,
        allowWithdrawal,
        allowBulkApproval,
        defaultDeadlineHours: Number(defaultDeadlineHours),
        requireTaskProof,
        requireTaskChecklist,
        reminderFrequencyHours: Number(reminderFrequencyHours),
        escalationHours: Number(escalationHours),
      });
      alert('Approval settings saved successfully.');
      onRefresh();
    } catch (err: any) {
      alert('Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-2xl text-xs">
      <div>
        <h2 className="text-base font-bold text-foreground flex items-center gap-2">
          <Settings className="w-4 h-4 text-primary" />
          <span>Approval Governance & Policies</span>
        </h2>
        <p className="text-muted-foreground mt-0.5">
          Workspace-wide configuration for self-approval, delegations, deadlines, and mandatory evidence.
        </p>
      </div>

      <div className="space-y-4">
        {/* Module Enablement */}
        <div className="p-4 rounded-xl border border-border bg-card space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <span className="font-bold text-foreground text-sm block">Enable Approvals System</span>
              <p className="text-muted-foreground mt-0.5">
                Enforce sign-off workflows for task completion and deliverables across this workspace.
              </p>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary"
            />
          </div>
        </div>

        {/* Security & Self-Approval */}
        <div className="p-4 rounded-xl border border-border bg-card space-y-3">
          <span className="font-bold text-foreground text-sm block">Security & Delegation Rules</span>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={allowSelfApproval}
              onChange={(e) => setAllowSelfApproval(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary mt-0.5 shrink-0"
            />
            <div>
              <span className="font-semibold text-foreground block">Allow Self-Approval by Default</span>
              <span className="text-muted-foreground text-[11px]">
                When disabled, a requester cannot approve their own requests even if they match an approver role.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={allowDelegation}
              onChange={(e) => setAllowDelegation(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary mt-0.5 shrink-0"
            />
            <div>
              <span className="font-semibold text-foreground block">Enable Approver Delegations</span>
              <span className="text-muted-foreground text-[11px]">
                Permit employees to temporarily delegate review responsibilities to backup approvers during leave.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={allowBulkApproval}
              onChange={(e) => setAllowBulkApproval(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary mt-0.5 shrink-0"
            />
            <div>
              <span className="font-semibold text-foreground block">Enable Bulk Approvals</span>
              <span className="text-muted-foreground text-[11px]">
                Allow managers to batch-approve multiple items simultaneously from the approval inbox.
              </span>
            </div>
          </label>
        </div>

        {/* Deadlines & Escalation */}
        <div className="p-4 rounded-xl border border-border bg-card space-y-3">
          <span className="font-bold text-foreground text-sm block">Turnaround & Escalation Timers</span>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-muted-foreground font-semibold block mb-1">
                Default Review Deadline (Hours)
              </label>
              <input
                type="number"
                min={1}
                value={defaultDeadlineHours}
                onChange={(e) => setDefaultDeadlineHours(Number(e.target.value))}
                className="w-full h-8 px-2.5 bg-background border border-border rounded-lg outline-none font-mono"
              />
            </div>

            <div>
              <label className="text-muted-foreground font-semibold block mb-1">
                Escalation Threshold (Hours)
              </label>
              <input
                type="number"
                min={1}
                value={escalationHours}
                onChange={(e) => setEscalationHours(Number(e.target.value))}
                className="w-full h-8 px-2.5 bg-background border border-border rounded-lg outline-none font-mono"
              />
            </div>
          </div>
        </div>

        {/* Task Completion Evidence Requirements */}
        <div className="p-4 rounded-xl border border-border bg-card space-y-3">
          <span className="font-bold text-foreground text-sm block">Task Sign-off Proof Requirements</span>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={requireTaskProof}
              onChange={(e) => setRequireTaskProof(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary mt-0.5 shrink-0"
            />
            <div>
              <span className="font-semibold text-foreground block">Mandatory Completion Proof / Attachments</span>
              <span className="text-muted-foreground text-[11px]">
                Require employees to submit completion evidence (screenshots, links, or notes) before approval submission.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={requireTaskChecklist}
              onChange={(e) => setRequireTaskChecklist(e.target.checked)}
              className="w-4 h-4 rounded border-border text-primary mt-0.5 shrink-0"
            />
            <div>
              <span className="font-semibold text-foreground block">Require 100% Checklist Completion</span>
              <span className="text-muted-foreground text-[11px]">
                Prevent task submission for approval until all checklist items are ticked off.
              </span>
            </div>
          </label>
        </div>
      </div>

      <div className="flex justify-end pt-2">
        <Button type="submit" size="sm" disabled={saving} className="gap-1.5 font-bold shadow-xs">
          <Save className="w-3.5 h-3.5" />
          <span>Save Policy Settings</span>
        </Button>
      </div>
    </form>
  );
}
