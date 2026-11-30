'use client';

import React, { useState } from 'react';
import {
  UserCheck,
  Plus,
  Trash2,
  Calendar,
  AlertCircle,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { ApprovalDelegation, approvalsApi } from '@/lib/api/approvals.api';

interface ApprovalDelegationsTabProps {
  delegations: ApprovalDelegation[];
  loading: boolean;
  workspaceId: string;
  users?: Array<{ id: string; displayName: string }>;
  onRefresh: () => void;
}

export function ApprovalDelegationsTab({
  delegations,
  loading,
  workspaceId,
  users = [],
  onRefresh,
}: ApprovalDelegationsTabProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [backupUserId, setBackupUserId] = useState('');
  const [startDate, setStartDate] = useState(new Date().toISOString().split('T')[0]);
  const [endDate, setEndDate] = useState(
    new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
  );
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupUserId) return;

    try {
      setSubmitting(true);
      await approvalsApi.createDelegation(workspaceId, {
        backupUserId,
        startDate: new Date(startDate).toISOString(),
        endDate: new Date(endDate).toISOString(),
        reason: reason.trim() || undefined,
      });
      setModalOpen(false);
      setReason('');
      onRefresh();
    } catch (err: any) {
      alert(err?.message || 'Failed to create delegation');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (!confirm('Are you sure you want to revoke this delegation?')) return;
    try {
      await approvalsApi.revokeDelegation(id);
      onRefresh();
    } catch (err: any) {
      alert('Failed to revoke delegation');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl text-xs">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-primary" />
            <span>Approval Delegation Management</span>
          </h2>
          <p className="text-muted-foreground mt-0.5">
            Temporarily transfer your sign-off authority to a designated colleague during leave or unavailability.
          </p>
        </div>

        <Button size="sm" onClick={() => setModalOpen(true)} className="gap-1.5 text-xs font-semibold">
          <Plus className="w-3.5 h-3.5" />
          <span>+ Add Delegation</span>
        </Button>
      </div>

      {loading ? (
        <div className="p-12 text-center text-muted-foreground">Loading delegations...</div>
      ) : delegations.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl p-12 text-center max-w-sm mx-auto text-xs text-muted-foreground">
          <UserCheck className="w-8 h-8 mx-auto text-muted-foreground/60 mb-2" />
          <p className="font-semibold text-foreground">No active delegations</p>
          <p className="mt-1">Add a backup approver to ensure workflows do not stall while you are away.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {delegations.map((del) => {
            const isExpired = new Date(del.endDate) < new Date();
            const isActive = del.isActive && !isExpired;

            return (
              <div
                key={del.id}
                className="border border-border/80 bg-card rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-foreground text-sm">
                      {del.primaryUser?.displayName} &rarr; {del.backupUser?.displayName}
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        isActive
                          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                          : 'bg-muted text-muted-foreground border-border'
                      }`}
                    >
                      {isActive ? 'Active' : isExpired ? 'Expired' : 'Revoked'}
                    </span>
                  </div>
                  <div className="text-muted-foreground flex items-center gap-2 text-[11px]">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>
                      {new Date(del.startDate).toLocaleDateString()} –{' '}
                      {new Date(del.endDate).toLocaleDateString()}
                    </span>
                  </div>
                  {del.reason && (
                    <p className="text-muted-foreground text-[11px] mt-1">Reason: {del.reason}</p>
                  )}
                </div>

                {del.isActive && !isExpired && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRevoke(del.id)}
                    className="h-7 text-xs text-destructive hover:bg-destructive/10 border-destructive/30"
                  >
                    Revoke
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* New Delegation Modal */}
      {modalOpen && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="bg-card border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-sm text-foreground">Add Approval Delegation</h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <div>
              <label className="text-muted-foreground font-semibold block mb-1">
                Designated Backup Approver *
              </label>
              <select
                required
                value={backupUserId}
                onChange={(e) => setBackupUserId(e.target.value)}
                className="w-full h-8 px-2 bg-background border border-border rounded-lg outline-none cursor-pointer"
              >
                <option value="">Select a team member...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground font-semibold block mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-8 px-2 bg-background border border-border rounded-lg outline-none"
                />
              </div>

              <div>
                <label className="text-muted-foreground font-semibold block mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-8 px-2 bg-background border border-border rounded-lg outline-none"
                />
              </div>
            </div>

            <div>
              <label className="text-muted-foreground font-semibold block mb-1">
                Reason / Absence Notes
              </label>
              <input
                type="text"
                placeholder="e.g. Annual Leave, Conference attendance"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full h-8 px-2 bg-background border border-border rounded-lg outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button type="button" variant="outline" size="sm" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitting || !backupUserId}>
                Create Delegation
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
