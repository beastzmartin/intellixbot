'use client';

import React, { useState } from 'react';
import {
  FileCheck2,
  CheckCircle2,
  XCircle,
  AlertCircle,
  AlertTriangle,
  Clock,
  Search,
  Filter,
  Check,
  CheckSquare,
  Square,
  ChevronDown,
  Layers,
  ArrowUpDown,
  List,
  Table as TableIcon,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { ApprovalRequest, ApprovalModuleType } from '@/lib/api/approvals.api';

interface ApprovalInboxTabProps {
  requests: ApprovalRequest[];
  loading: boolean;
  activeSubTab: string;
  onSelectSubTab: (tab: string) => void;
  selectedModule: string;
  onSelectModule: (module: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenReview: (request: ApprovalRequest) => void;
  onBulkAction: (action: 'APPROVE' | 'REJECT' | 'REMIND', requestIds: string[], reason?: string) => Promise<void>;
  currentUserId?: string;
}

export function ApprovalInboxTab({
  requests,
  loading,
  activeSubTab,
  onSelectSubTab,
  selectedModule,
  onSelectModule,
  searchQuery,
  onSearchChange,
  onOpenReview,
  onBulkAction,
  currentUserId,
}: ApprovalInboxTabProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'LIST' | 'TABLE'>('LIST');
  const [bulkRejectModalOpen, setBulkRejectModalOpen] = useState(false);
  const [bulkRejectReason, setBulkRejectReason] = useState('');
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);

  const subTabs = [
    { id: 'AWAITING_MY_APPROVAL', label: 'Awaiting My Sign-off' },
    { id: 'PENDING', label: 'Pending Review' },
    { id: 'SUBMITTED_BY_ME', label: 'Submitted by Me' },
    { id: 'APPROVED', label: 'Approved' },
    { id: 'CHANGES_REQUESTED', label: 'Changes Requested' },
    { id: 'REJECTED', label: 'Rejected' },
    { id: 'OVERDUE', label: 'Overdue' },
    { id: 'ALL', label: 'All Requests' },
  ];

  const modules: Array<{ id: string; label: string }> = [
    { id: 'ALL', label: 'All Modules' },
    { id: 'TASK', label: 'Tasks' },
    { id: 'PROJECT', label: 'Projects' },
    { id: 'TIME_TRACKING', label: 'Time Tracking' },
    { id: 'ATTENDANCE', label: 'Attendance' },
    { id: 'CLIENT', label: 'Client Approvals' },
  ];

  const toggleSelectAll = () => {
    if (selectedIds.length === requests.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(requests.map((r) => r.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]));
  };

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return;
    try {
      setIsBulkSubmitting(true);
      await onBulkAction('APPROVE', selectedIds);
      setSelectedIds([]);
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  const handleBulkRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkRejectReason.trim()) return;
    try {
      setIsBulkSubmitting(true);
      await onBulkAction('REJECT', selectedIds, bulkRejectReason.trim());
      setSelectedIds([]);
      setBulkRejectModalOpen(false);
      setBulkRejectReason('');
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-tab Navigation */}
      <div className="flex items-center gap-1.5 border-b border-border pb-2 overflow-x-auto text-xs">
        {subTabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onSelectSubTab(tab.id)}
            className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition-colors ${
              activeSubTab === tab.id
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 max-w-md">
          <div className="relative w-full">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search by title, key, requester, or notes..."
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full h-8 pl-8 pr-3 text-xs bg-background border border-border rounded-lg outline-none focus:ring-1 focus:ring-primary text-foreground"
            />
          </div>

          {/* Module Selector */}
          <select
            value={selectedModule}
            onChange={(e) => onSelectModule(e.target.value)}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground focus:outline-none cursor-pointer"
          >
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {/* View toggle */}
          <div className="flex items-center rounded-lg border border-border p-0.5 bg-muted/40">
            <button
              onClick={() => setViewMode('LIST')}
              className={`p-1.5 rounded ${viewMode === 'LIST' ? 'bg-background shadow-xs text-foreground' : 'text-muted-foreground'}`}
              title="List View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode('TABLE')}
              className={`p-1.5 rounded ${viewMode === 'TABLE' ? 'bg-background shadow-xs text-foreground' : 'text-muted-foreground'}`}
              title="Table View"
            >
              <TableIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="p-3 bg-primary/10 border border-primary/20 rounded-xl flex items-center justify-between text-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <span className="font-semibold text-primary">
              {selectedIds.length} request{selectedIds.length > 1 ? 's' : ''} selected
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={handleBulkApprove}
              disabled={isBulkSubmitting}
              className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              Bulk Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setBulkRejectModalOpen(true)}
              disabled={isBulkSubmitting}
              className="h-7 text-xs text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
            >
              Bulk Reject
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds([])}
              className="h-7 text-xs"
            >
              Cancel
            </Button>
          </div>
        </div>
      )}

      {/* Requests Content */}
      {loading ? (
        <div className="p-12 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
          <Clock className="w-5 h-5 animate-spin text-primary" />
          <span>Loading approval queue...</span>
        </div>
      ) : requests.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl p-12 text-center max-w-sm mx-auto text-xs text-muted-foreground">
          <FileCheck2 className="w-8 h-8 mx-auto text-muted-foreground/60 mb-2" />
          <p className="font-semibold text-foreground">No approval requests found</p>
          <p className="mt-1">There are no sign-offs matching the current filters.</p>
        </div>
      ) : viewMode === 'LIST' ? (
        /* List View */
        <div className="space-y-3">
          {requests.map((req) => {
            const isSelected = selectedIds.includes(req.id);
            const isDueSoon = req.dueAt && new Date(req.dueAt) < new Date();

            return (
              <div
                key={req.id}
                className={`border bg-card rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-all shadow-xs ${
                  isSelected ? 'border-primary ring-1 ring-primary' : 'border-border/80 hover:border-primary/40'
                }`}
              >
                <div className="flex items-start sm:items-center space-x-3 min-w-0 flex-1">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelectOne(req.id)}
                    className="w-4 h-4 rounded border-border text-primary cursor-pointer mt-1 sm:mt-0 shrink-0"
                  />
                  <Avatar
                    name={req.requester.displayName}
                    src={req.requester.avatarUrl || undefined}
                    size="sm"
                    className="h-9 w-9 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-foreground">
                        {req.title || req.task?.title || 'Approval Request'}
                      </span>
                      {req.task?.taskKey && (
                        <span className="font-mono text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                          {req.task.taskKey}
                        </span>
                      )}
                      <Badge variant="outline" className="text-[10px] uppercase font-mono">
                        {req.module}
                      </Badge>
                      {req.priority && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            req.priority === 'URGENT'
                              ? 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                              : req.priority === 'HIGH'
                              ? 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                              : 'bg-muted text-muted-foreground border-border'
                          }`}
                        >
                          {req.priority}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-1 flex-wrap">
                      <span>Requested by <strong>{req.requester.displayName}</strong></span>
                      <span>•</span>
                      <span className="font-medium text-foreground">Stage {req.currentStage} of {req.totalStages}</span>
                      <span>•</span>
                      <span>Submitted {new Date(req.requestedAt).toLocaleDateString()}</span>
                      {req.dueAt && (
                        <>
                          <span>•</span>
                          <span className={isDueSoon ? 'text-destructive font-semibold' : ''}>
                            Due {new Date(req.dueAt).toLocaleDateString()}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 justify-end shrink-0">
                  <span
                    className={`text-[10px] font-semibold px-2.5 py-1 rounded-full border ${
                      req.status === 'APPROVED'
                        ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                        : req.status === 'REJECTED'
                        ? 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                        : req.status === 'CHANGES_REQUESTED'
                        ? 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                        : 'bg-primary/10 text-primary border-primary/20'
                    }`}
                  >
                    {req.status}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenReview(req)}
                    className="h-8 text-xs font-semibold"
                  >
                    Review Details
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="border border-border rounded-xl overflow-hidden bg-card text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 font-semibold text-muted-foreground">
                <th className="p-3 w-8">
                  <input
                    type="checkbox"
                    checked={selectedIds.length === requests.length && requests.length > 0}
                    onChange={toggleSelectAll}
                    className="w-3.5 h-3.5 rounded border-border"
                  />
                </th>
                <th className="p-3">Title / Subject</th>
                <th className="p-3">Module</th>
                <th className="p-3">Requester</th>
                <th className="p-3">Stage</th>
                <th className="p-3">Priority</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {requests.map((req) => (
                <tr key={req.id} className="hover:bg-muted/30 transition-colors">
                  <td className="p-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(req.id)}
                      onChange={() => toggleSelectOne(req.id)}
                      className="w-3.5 h-3.5 rounded border-border"
                    />
                  </td>
                  <td className="p-3 font-semibold text-foreground max-w-xs truncate">
                    {req.title || req.task?.title || 'Approval Request'}
                  </td>
                  <td className="p-3">
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {req.module}
                    </Badge>
                  </td>
                  <td className="p-3 text-muted-foreground">{req.requester.displayName}</td>
                  <td className="p-3 text-muted-foreground">
                    Stage {req.currentStage}/{req.totalStages}
                  </td>
                  <td className="p-3">
                    <span className="text-[10px] font-medium">{req.priority}</span>
                  </td>
                  <td className="p-3">
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                        req.status === 'APPROVED'
                          ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20'
                          : req.status === 'REJECTED'
                          ? 'bg-rose-500/10 text-rose-600 border-rose-500/20'
                          : req.status === 'CHANGES_REQUESTED'
                          ? 'bg-amber-500/10 text-amber-600 border-amber-500/20'
                          : 'bg-primary/10 text-primary border-primary/20'
                      }`}
                    >
                      {req.status}
                    </span>
                  </td>
                  <td className="p-3 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onOpenReview(req)}
                      className="h-7 text-xs font-semibold text-primary"
                    >
                      Review
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Bulk Reject Modal */}
      {bulkRejectModalOpen && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleBulkRejectSubmit}
            className="bg-card border border-border rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-semibold text-sm text-destructive flex items-center gap-2">
                <XCircle className="w-4 h-4" />
                <span>Bulk Reject {selectedIds.length} Requests</span>
              </h3>
              <button
                type="button"
                onClick={() => setBulkRejectModalOpen(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>
            <div>
              <label className="text-muted-foreground font-medium block mb-1">
                Mandatory Rejection Reason
              </label>
              <textarea
                rows={3}
                required
                placeholder="State why these requests are being declined..."
                value={bulkRejectReason}
                onChange={(e) => setBulkRejectReason(e.target.value)}
                className="w-full bg-background border border-border rounded-lg p-2.5 text-xs outline-none focus:ring-1 focus:ring-destructive"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setBulkRejectModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={!bulkRejectReason.trim() || isBulkSubmitting}
                className="bg-rose-600 hover:bg-rose-700 text-white"
              >
                Confirm Bulk Rejection
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
