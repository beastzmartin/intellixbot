'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  FileCheck2,
  LayoutDashboard,
  Inbox,
  GitFork,
  UserCheck,
  Settings,
  RefreshCw,
  Plus,
  AlertCircle,
  CheckCircle2,
  Layers,
  Sparkles,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useAuth } from '@/lib/auth/AuthContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import {
  approvalsApi,
  ApprovalRequest,
  ApprovalDashboardSummary,
  ApprovalWorkflow,
  ApprovalDelegation,
  ApprovalSettings,
  ApprovalModuleType,
} from '@/lib/api/approvals.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { projectsApi } from '@/lib/api/projects.api';

// Subcomponents
import { ApprovalDashboardTab } from '@/components/approvals/ApprovalDashboardTab';
import { ApprovalInboxTab } from '@/components/approvals/ApprovalInboxTab';
import { ApprovalWorkflowBuilder } from '@/components/approvals/ApprovalWorkflowBuilder';
import { ApprovalDelegationsTab } from '@/components/approvals/ApprovalDelegationsTab';
import { ApprovalSettingsTab } from '@/components/approvals/ApprovalSettingsTab';
import { ApprovalReviewDrawer } from '@/components/approvals/ApprovalReviewDrawer';

type MainTab = 'DASHBOARD' | 'INBOX' | 'WORKFLOWS' | 'DELEGATIONS' | 'SETTINGS';

export default function ApprovalsPage() {
  const { activeWorkspaceId, workspaceEpoch, activePermissionMatrix } = useWorkspace();
  const isOwner = activePermissionMatrix?.isOwner ?? false;
  const { user } = useAuth();

  // Navigation & View State
  const [activeTab, setActiveTab] = useState<MainTab>('DASHBOARD');
  const [inboxSubTab, setInboxSubTab] = useState('AWAITING_MY_APPROVAL');
  const [selectedModule, setSelectedModule] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Data State
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<ApprovalDashboardSummary | null>(null);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [workflows, setWorkflows] = useState<ApprovalWorkflow[]>([]);
  const [delegations, setDelegations] = useState<ApprovalDelegation[]>([]);
  const [settings, setSettings] = useState<ApprovalSettings | null>(null);

  // Aux Entities for Selectors
  const [workspaceMembers, setWorkspaceMembers] = useState<Array<{ id: string; displayName: string }>>([]);
  const [workspaceDepartments, setWorkspaceDepartments] = useState<Array<{ id: string; name: string }>>([]);
  const [workspaceProjects, setWorkspaceProjects] = useState<Array<{ id: string; name: string }>>([]);

  // Drawer / Inspection State
  const [selectedRequest, setSelectedRequest] = useState<ApprovalRequest | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Quick Request Modal State
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitTitle, setSubmitTitle] = useState('');
  const [submitModule, setSubmitModule] = useState<ApprovalModuleType>('TASK');
  const [submitPriority, setSubmitPriority] = useState<'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW'>('MEDIUM');
  const [submitNotes, setSubmitNotes] = useState('');
  const [submitEvidenceUrl, setSubmitEvidenceUrl] = useState('');
  const [isSubmittingNewRequest, setIsSubmittingNewRequest] = useState(false);

  // Primary Data Loader
  const loadApprovalsData = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const [sumData, reqsData, wfData, delData, settsData] = await Promise.all([
        approvalsApi.getDashboardSummary(activeWorkspaceId).catch(() => null),
        approvalsApi.listRequests(activeWorkspaceId).catch(() => []),
        approvalsApi.listWorkflows(activeWorkspaceId).catch(() => []),
        approvalsApi.listDelegations(activeWorkspaceId).catch(() => []),
        approvalsApi.getSettings(activeWorkspaceId).catch(() => null),
      ]);

      setSummary(sumData);
      setRequests(reqsData && 'items' in reqsData ? reqsData.items : Array.isArray(reqsData) ? reqsData : []);
      setWorkflows(wfData);
      setDelegations(delData);
      setSettings(settsData);
    } catch (err) {
      console.error('Failed to load approvals workspace data:', err);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  // Load auxiliary members, departments, and projects for pickers
  const loadAuxData = useCallback(async () => {
    if (!activeWorkspaceId) return;
    try {
      const [members, deps, projs] = await Promise.all([
        workspacesApi.getMembers(activeWorkspaceId).catch(() => []),
        workspacesApi.getDepartments(activeWorkspaceId).catch(() => []),
        projectsApi.getProjects(activeWorkspaceId).catch(() => []),
      ]);

      setWorkspaceMembers(
        members.map((m: any) => ({
          id: m.userId || m.id,
          displayName: m.user?.displayName || m.displayName || m.name || 'Member',
        }))
      );
      setWorkspaceDepartments(deps.map((d: any) => ({ id: d.id, name: d.name })));
      setWorkspaceProjects(projs.map((p: any) => ({ id: p.id, name: p.name })));
    } catch (err) {
      console.error('Failed to load aux entities:', err);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    loadApprovalsData();
    loadAuxData();
  }, [loadApprovalsData, loadAuxData]);

  // Realtime synchronization: reactively reload on approval updates
  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}:approvals` : '', {
    'approval.created': () => loadApprovalsData(),
    'approval.updated': () => loadApprovalsData(),
    'approval.decided': () => loadApprovalsData(),
    'approval.stage_advanced': () => loadApprovalsData(),
  });

  // Handle open review drawer
  const handleOpenReview = (request: ApprovalRequest) => {
    setSelectedRequest(request);
    setIsDrawerOpen(true);
  };

  // Close review drawer
  const handleCloseReview = () => {
    setIsDrawerOpen(false);
    setSelectedRequest(null);
  };

  // Bulk actions from inbox
  const handleBulkAction = async (
    action: 'APPROVE' | 'REJECT' | 'REMIND',
    requestIds: string[],
    reason?: string
  ) => {
    if (!activeWorkspaceId) return;
    try {
      await approvalsApi.bulkAction(activeWorkspaceId, {
        requestIds,
        action,
        comment: reason,
      });
      await loadApprovalsData();
    } catch (err) {
      console.error('Bulk approval action failed:', err);
      throw err;
    }
  };

  // Create new ad-hoc approval request
  const handleCreateApprovalRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !submitTitle.trim()) return;

    try {
      setIsSubmittingNewRequest(true);
      await approvalsApi.createRequest(activeWorkspaceId, {
        title: submitTitle.trim(),
        module: submitModule,
        entityType: submitModule,
        priority: submitPriority,
        notes: submitNotes.trim() || undefined,
        evidenceUrls: submitEvidenceUrl.trim() ? [submitEvidenceUrl.trim()] : undefined,
      });
      setSubmitTitle('');
      setSubmitNotes('');
      setSubmitEvidenceUrl('');
      setSubmitModalOpen(false);
      await loadApprovalsData();
      setActiveTab('INBOX');
      setInboxSubTab('SUBMITTED_BY_ME');
    } catch (err) {
      console.error('Failed to submit approval request:', err);
    } finally {
      setIsSubmittingNewRequest(false);
    }
  };

  // Navigation handlers from dashboard cards
  const handleDashboardNavigate = (targetSubTab: string) => {
    setActiveTab('INBOX');
    setInboxSubTab(targetSubTab);
  };

  const awaitingCount = summary?.metrics?.awaitingMyApproval ?? 
    requests.filter((r) => r.status === 'PENDING' || r.status === 'IN_REVIEW').length;

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-background text-foreground">
      {/* Top Banner & Header */}
      <div className="shrink-0 border-b border-border bg-card/60 px-6 py-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-primary/10 text-primary rounded-xl shadow-xs">
                <FileCheck2 className="w-5 h-5" />
              </div>
              <h1 className="text-xl font-bold tracking-tight">Approval Management</h1>
              {awaitingCount > 0 && (
                <Badge variant="destructive" className="animate-pulse text-xs px-2 py-0.5">
                  {awaitingCount} Awaiting Sign-off
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Multi-level governance engine, visual workflow builder, and deliverable sign-offs across projects, tasks, and attendance.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={loadApprovalsData}
              disabled={loading}
              className="gap-1.5 text-xs"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              Refresh
            </Button>
            <Button
              size="sm"
              onClick={() => setSubmitModalOpen(true)}
              className="gap-1.5 text-xs shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              New Request
            </Button>
          </div>
        </div>

        {/* Primary Navigation Tabs */}
        <div className="flex items-center gap-1 border-t border-border/60 mt-4 pt-3 overflow-x-auto scrollbar-none text-xs">
          <button
            onClick={() => setActiveTab('DASHBOARD')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all shrink-0',
              activeTab === 'DASHBOARD'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            Overview Dashboard
          </button>

          <button
            onClick={() => setActiveTab('INBOX')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all shrink-0 relative',
              activeTab === 'INBOX'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Inbox className="w-3.5 h-3.5" />
            Approvals Queue
            {awaitingCount > 0 && (
              <span
                className={cn(
                  'ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold',
                  activeTab === 'INBOX' ? 'bg-primary-foreground text-primary' : 'bg-destructive text-destructive-foreground'
                )}
              >
                {awaitingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('WORKFLOWS')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all shrink-0',
              activeTab === 'WORKFLOWS'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <GitFork className="w-3.5 h-3.5" />
            Workflow Builder
            <span className="text-[10px] opacity-75">({workflows.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('DELEGATIONS')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all shrink-0',
              activeTab === 'DELEGATIONS'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Delegations
            {delegations.filter((d) => d.isActive).length > 0 && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('SETTINGS')}
            className={cn(
              'flex items-center gap-2 px-3.5 py-1.5 rounded-lg font-medium transition-all shrink-0',
              activeTab === 'SETTINGS'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            )}
          >
            <Settings className="w-3.5 h-3.5" />
            Settings & Governance
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6">
        {activeTab === 'DASHBOARD' && (
          <ApprovalDashboardTab
            summary={summary}
            loading={loading}
            onSelectTab={handleDashboardNavigate}
            onOpenReview={handleOpenReview}
          />
        )}

        {activeTab === 'INBOX' && (
          <ApprovalInboxTab
            requests={requests}
            loading={loading}
            activeSubTab={inboxSubTab}
            onSelectSubTab={setInboxSubTab}
            selectedModule={selectedModule}
            onSelectModule={setSelectedModule}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenReview={handleOpenReview}
            onBulkAction={handleBulkAction}
            currentUserId={user?.id}
          />
        )}

        {activeTab === 'WORKFLOWS' && (
          <ApprovalWorkflowBuilder
            workflows={workflows}
            loading={loading}
            workspaceId={activeWorkspaceId || ''}
            onRefresh={loadApprovalsData}
            users={workspaceMembers}
            departments={workspaceDepartments}
            projects={workspaceProjects}
          />
        )}

        {activeTab === 'DELEGATIONS' && (
          <ApprovalDelegationsTab
            delegations={delegations}
            loading={loading}
            workspaceId={activeWorkspaceId || ''}
            users={workspaceMembers}
            onRefresh={loadApprovalsData}
          />
        )}

        {activeTab === 'SETTINGS' && (
          <ApprovalSettingsTab
            settings={settings}
            loading={loading}
            workspaceId={activeWorkspaceId || ''}
            onRefresh={loadApprovalsData}
          />
        )}
      </div>

      {/* Slide-over Deep Review Drawer */}
      <ApprovalReviewDrawer
        request={selectedRequest}
        isOpen={isDrawerOpen}
        onClose={handleCloseReview}
        onRefresh={loadApprovalsData}
        currentUserId={user?.id}
        isWorkspaceOwner={isOwner}
      />

      {/* Quick Create Approval Request Modal */}
      {submitModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-surface border border-border rounded-2xl w-full max-w-lg shadow-2xl p-6 space-y-4 animate-in fade-in duration-150">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-primary/10 text-primary">
                  <Plus className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm">Submit New Approval Request</h3>
              </div>
              <button
                onClick={() => setSubmitModalOpen(false)}
                className="text-muted-foreground hover:text-foreground text-xs p-1 rounded-md"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateApprovalRequest} className="space-y-4 text-xs">
              <div>
                <label className="font-medium text-foreground block mb-1">
                  Request Title <span className="text-destructive">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Q4 Budget Sign-off / Task Delivery Review"
                  value={submitTitle}
                  onChange={(e) => setSubmitTitle(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-medium text-foreground block mb-1">Module Category</label>
                  <select
                    value={submitModule}
                    onChange={(e) => setSubmitModule(e.target.value as ApprovalModuleType)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="TASK">Task Delivery</option>
                    <option value="PROJECT">Project Milestone</option>
                    <option value="TIME_TRACKING">Time Tracking / Timesheet</option>
                    <option value="ATTENDANCE">Attendance Correction</option>
                    <option value="CLIENT_DELIVERABLE">Client Deliverable</option>
                    <option value="EXPENSE">Expense / Budget</option>
                    <option value="GENERAL">General Sign-off</option>
                  </select>
                </div>

                <div>
                  <label className="font-medium text-foreground block mb-1">Priority</label>
                  <select
                    value={submitPriority}
                    onChange={(e) => setSubmitPriority(e.target.value as any)}
                    className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="URGENT">🔴 Urgent</option>
                    <option value="HIGH">🟠 High</option>
                    <option value="MEDIUM">🟡 Medium</option>
                    <option value="LOW">🔵 Low</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-medium text-foreground block mb-1">Evidence or Link URL</label>
                <input
                  type="url"
                  placeholder="https://... (Figma, GitHub PR, Google Drive, Document)"
                  value={submitEvidenceUrl}
                  onChange={(e) => setSubmitEvidenceUrl(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="font-medium text-foreground block mb-1">Submission Notes</label>
                <textarea
                  rows={3}
                  placeholder="Explain why this requires approval and highlight key items for the review team..."
                  value={submitNotes}
                  onChange={(e) => setSubmitNotes(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg p-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSubmitModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isSubmittingNewRequest || !submitTitle.trim()}
                >
                  {isSubmittingNewRequest ? 'Submitting...' : 'Submit Request'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
