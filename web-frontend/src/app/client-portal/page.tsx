'use client';

import React, { useEffect, useState, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Briefcase,
  CheckCircle2,
  XCircle,
  MessageSquare,
  Paperclip,
  Flag,
  Layers,
  Bell,
  Settings,
  Download,
  Upload,
  Plus,
  Send,
  LogOut,
  FileCheck,
  Calendar,
  AlertTriangle,
  BarChart3,
  RotateCcw,
  ArrowLeft,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { Avatar } from '@/components/ui/Avatar';
import { AssetImage } from '@/components/ui/AssetImage';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/Dialog';
import { clientsApi } from '@/lib/api/clients.api';
import { dashboardsApi, type SmartActionCenterResponse } from '@/lib/api/dashboards.api';
import {
  PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
  formatFileUploadError,
  readFileAsBase64WithProgress,
  validateClientFileForUpload,
} from '@/lib/files/uploadValidation';
import { SmartActionCenterWidget } from '@/components/dashboards/SmartActionCenterWidget';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';

type PortalTab = 'overview' | 'tasks' | 'approvals' | 'milestones' | 'files' | 'comments' | 'settings';

function ClientPortalContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, logout } = useAuth();
  const { isExternalClientOnly } = useWorkspace();

  const [portalProjects, setPortalProjects] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(searchParams.get('projectId') || '');
  const [workspaceData, setWorkspaceData] = useState<any>(null);
  const [clientActionCenter, setClientActionCenter] = useState<SmartActionCenterResponse | null>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<PortalTab>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Task request modal
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [reqPriority, setReqPriority] = useState('MEDIUM');
  const [reqDueDate, setReqDueDate] = useState('');

  // Comments composer
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [portalNotice, setPortalNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [portalUploadProgress, setPortalUploadProgress] = useState<{ fileName: string; percent: number } | null>(null);
  const [failedPortalFile, setFailedPortalFile] = useState<File | null>(null);
  const [selectedBusinessWsId, setSelectedBusinessWsId] = useState<string>('ALL');

  // Approval feedback modal
  const [decidingApproval, setDecidingApproval] = useState<any>(null);
  const [decisionType, setDecisionType] = useState<'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED'>('APPROVED');
  const [decisionFeedback, setDecisionFeedback] = useState('');

  // Settings / Profile
  const [prefFreq, setPrefFreq] = useState('INSTANT');
  const [prefEmail, setPrefEmail] = useState(true);
  const [prefWhatsapp, setPrefWhatsapp] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [savingPref, setSavingPref] = useState(false);

  const loadProjectsList = useCallback(async () => {
    try {
      setLoading(true);
      const [list, notifs, prof] = await Promise.all([
        clientsApi.listPortalProjects().catch(() => []),
        clientsApi.listPortalNotifications().catch(() => []),
        clientsApi.getPortalProfile().catch(() => null),
      ]);
      setPortalProjects(list || []);
      setNotifications(notifs || []);
      if (prof) {
        setProfileName(prof.displayName || '');
        setProfileEmail(prof.email || '');
      }

      const paramId = searchParams.get('projectId');
      const targetId =
        (paramId && list.some((p) => p.project.id === paramId) && paramId) ||
        selectedProjectId ||
        list[0]?.project?.id ||
        '';
      setSelectedProjectId(targetId);
    } finally {
      setLoading(false);
    }
  }, [searchParams]);

  const loadSelectedWorkspace = useCallback(async () => {
    if (!selectedProjectId) {
      setWorkspaceData(null);
      return;
    }
    try {
      setError(null);
      const data = await clientsApi.getPortalProject(selectedProjectId);
      setWorkspaceData(data);
      setPrefFreq(data.projectClient?.notificationFrequency || 'INSTANT');
      setPrefEmail(Boolean(data.projectClient?.receiveEmailUpdates));
      setPrefWhatsapp(Boolean(data.projectClient?.receiveWhatsappUpdates));
      const wsId = data?.project?.workspaceId || data?.project?.workspace?.id;
      if (wsId) {
        dashboardsApi
          .getActionCenter(wsId, { perspective: 'CLIENT_PORTAL', projectId: selectedProjectId })
          .then(setClientActionCenter)
          .catch(() => setClientActionCenter(null));
      } else {
        setClientActionCenter(null);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load Client Portal workspace.');
      setWorkspaceData(null);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    loadProjectsList();
  }, [loadProjectsList]);

  useEffect(() => {
    loadSelectedWorkspace();
  }, [loadSelectedWorkspace]);

  useRealtimeChannel(selectedProjectId ? `project:${selectedProjectId}` : null, {
    'client.approval.requested': () => void loadSelectedWorkspace(),
    'client.approval.decided': () => void loadSelectedWorkspace(),
    'client.comment.added': () => void loadSelectedWorkspace(),
    'project.updated': () => void loadSelectedWorkspace(),
  });

  const handleSubmitTaskRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !reqTitle.trim()) return;
    await clientsApi.submitPortalTaskRequest(selectedProjectId, {
      title: reqTitle.trim(),
      description: reqDesc.trim() || undefined,
      priority: reqPriority,
      dueDate: reqDueDate ? new Date(reqDueDate).toISOString() : undefined,
    });
    setRequestOpen(false);
    setReqTitle('');
    setReqDesc('');
    setReqDueDate('');
    await loadSelectedWorkspace();
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !commentText.trim()) return;
    try {
      setPostingComment(true);
      await clientsApi.addPortalComment(selectedProjectId, { content: commentText.trim() });
      setCommentText('');
      await loadSelectedWorkspace();
    } finally {
      setPostingComment(false);
    }
  };

  const uploadPortalSelectedFile = async (file: File) => {
    if (!selectedProjectId) return;
    const validation = validateClientFileForUpload(file, {
      allowedExtensions: PROJECT_AND_PORTAL_ALLOWED_EXTENSIONS,
    });
    if (!validation.valid) {
      setPortalNotice({ type: 'err', text: validation.message || 'Unsupported file.' });
      return;
    }
    setFailedPortalFile(null);
    setPortalNotice(null);
    setPortalUploadProgress({ fileName: file.name, percent: 5 });
    try {
      const base64 = await readFileAsBase64WithProgress(file, (pct) =>
        setPortalUploadProgress({ fileName: file.name, percent: pct }),
      );
      setPortalUploadProgress({ fileName: file.name, percent: 75 });
      await clientsApi.uploadPortalFile(selectedProjectId, {
        originalFileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        contentBase64: base64,
      });
      setPortalUploadProgress({ fileName: file.name, percent: 100 });
      setPortalNotice({ type: 'ok', text: `Uploaded "${file.name}" securely.` });
      await loadSelectedWorkspace();
    } catch (err: any) {
      setFailedPortalFile(file);
      setPortalNotice({ type: 'err', text: formatFileUploadError(err, 'File upload failed.') });
    } finally {
      setPortalUploadProgress(null);
    }
  };

  const handleUploadPortalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedProjectId) return;
    await uploadPortalSelectedFile(file);
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decidingApproval || !selectedProjectId) return;
    try {
      await clientsApi.decidePortalApproval(selectedProjectId, decidingApproval.id, {
        decision: decisionType,
        submissionCount: decidingApproval.submissionCount,
        feedback: decisionFeedback.trim() || undefined,
      });
      setPortalNotice({
        type: 'ok',
        text: `Deliverable marked as ${decisionType.replace(/_/g, ' ').toLowerCase()}.`,
      });
      setDecidingApproval(null);
      setDecisionFeedback('');
      await Promise.all([loadSelectedWorkspace(), loadProjectsList()]);
    } catch (err: any) {
      setPortalNotice({ type: 'err', text: err?.message || 'Unable to submit decision.' });
    }
  };

  const handleSavePortalSettings = async () => {
    if (!selectedProjectId) return;
    try {
      setSavingPref(true);
      await Promise.all([
        clientsApi.updatePortalPreferences(selectedProjectId, {
          notificationFrequency: prefFreq,
          receiveEmailUpdates: prefEmail,
          receiveWhatsappUpdates: prefWhatsapp,
        }),
        clientsApi.updatePortalProfile({
          displayName: profileName.trim() || undefined,
          email: profileEmail.trim() || undefined,
        }),
      ]);
      await loadSelectedWorkspace();
    } finally {
      setSavingPref(false);
    }
  };

  const perms = workspaceData?.permissions || {};
  const project = workspaceData?.project;
  const approvals = workspaceData?.approvals || [];
  const pendingApprovals = approvals.filter((a: any) => a.status === 'AWAITING_CLIENT_APPROVAL');
  const totalPortalPending = portalProjects.reduce((sum, p) => sum + Number(p.pendingApprovals || 0), 0);
  const businessWorkspaces = Array.from(
    new Map(
      portalProjects
        .filter((p) => p.project?.workspace?.id)
        .map((p) => [p.project.workspace.id, p.project.workspace]),
    ).values(),
  );
  const visiblePortalProjects =
    selectedBusinessWsId === 'ALL'
      ? portalProjects
      : portalProjects.filter((p) => p.project?.workspace?.id === selectedBusinessWsId);
  const unreadNotifCount = notifications.filter((n) => !n.readAt && !n.isRead).length;

  const brandColor = project?.workspace?.brandColor || project?.color || '#4f46e5';

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      {/* Branded Portal Top Header */}
      <header className="h-16 border-b border-border bg-card px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 shadow-xs"
            style={{ backgroundColor: brandColor }}
          >
            {project?.workspace?.logoUrl ? (
              <AssetImage
                src={project.workspace.logoUrl}
                alt=""
                className="w-9 h-9 rounded-xl object-cover"
                fallback={<Briefcase className="w-4 h-4" />}
              />
            ) : (
              <Briefcase className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-extrabold tracking-tight truncate">
              {project?.workspace?.brandName || project?.workspace?.name || 'Client Portal'}
            </p>
            <p className="text-[11px] text-muted-foreground truncate">
              External Client Workspace · {workspaceData?.client?.name || user?.displayName || 'Client'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {businessWorkspaces.length > 1 && (
            <select
              aria-label="Switch Client Business Workspace"
              value={selectedBusinessWsId}
              onChange={(e) => {
                const wsId = e.target.value;
                setSelectedBusinessWsId(wsId);
                const firstInWs = portalProjects.find(
                  (p) => wsId === 'ALL' || p.project?.workspace?.id === wsId,
                );
                if (firstInWs) setSelectedProjectId(firstInWs.project.id);
              }}
              className="h-9 rounded-xl border border-border bg-input px-2.5 text-xs font-semibold hidden sm:block max-w-[170px]"
            >
              <option value="ALL">All Businesses ({businessWorkspaces.length})</option>
              {businessWorkspaces.map((ws: any) => (
                <option key={ws.id} value={ws.id}>
                  {ws.brandName || ws.name}
                </option>
              ))}
            </select>
          )}

          {visiblePortalProjects.length > 0 && (
            <select
              aria-label="Switch Shared Project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="h-9 rounded-xl border border-border bg-input px-3 text-xs font-semibold max-w-[200px] sm:max-w-xs"
            >
              {visiblePortalProjects.map((p) => (
                <option key={p.project.id} value={p.project.id}>
                  {p.project.icon || '📁'} {p.project.name}
                </option>
              ))}
            </select>
          )}

          {!isExternalClientOnly && (
            <Button size="sm" variant="outline" onClick={() => router.push('/dashboard')} className="h-8 text-xs gap-1 hidden md:inline-flex">
              <ArrowLeft className="w-3.5 h-3.5" /> Team Workspace
            </Button>
          )}

          <div className="relative">
            <Button
              size="sm"
              variant="ghost"
              aria-label="Toggle Portal Notifications"
              onClick={() => setNotifOpen(!notifOpen)}
              className="h-9 w-9 p-0 relative"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-primary" />
              )}
            </Button>
            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-border bg-card shadow-2xl p-3 z-50 space-y-2">
                <p className="text-xs font-bold border-b border-border pb-2">Portal Updates</p>
                <div className="max-h-64 overflow-y-auto space-y-2 text-xs">
                  {notifications.length === 0 ? (
                    <p className="text-muted-foreground py-4 text-center">No recent portal notifications.</p>
                  ) : (
                    notifications.slice(0, 10).map((n) => (
                      <div key={n.id} className="p-2 rounded-lg bg-muted/30">
                        <p className="font-semibold">{n.title}</p>
                        <p className="text-[11px] text-muted-foreground">{n.body}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <Button size="sm" variant="ghost" onClick={logout} className="h-8 text-xs gap-1 text-muted-foreground">
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </Button>
        </div>
      </header>

      {/* Body */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-8 space-y-6">
        {portalNotice && (
          <div
            className={`rounded-xl border p-3 text-xs flex items-center justify-between ${portalNotice.type === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
              }`}
          >
            <span className="font-semibold">{portalNotice.text}</span>
            <button type="button" onClick={() => setPortalNotice(null)} className="underline text-[11px]">
              Dismiss
            </button>
          </div>
        )}

        {!loading && portalProjects.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3.5 border-border/70">
              <p className="text-[10px] font-bold uppercase text-muted-foreground">Shared Projects</p>
              <p className="text-xl font-extrabold mt-0.5">{portalProjects.length}</p>
            </Card>
            <Card className="p-3.5 border-border/70">
              <p className="text-[10px] font-bold uppercase text-muted-foreground">Pending Your Action</p>
              <p className="text-xl font-extrabold text-amber-600 dark:text-amber-400 mt-0.5">{totalPortalPending}</p>
            </Card>
            <Card className="p-3.5 border-border/70">
              <p className="text-[10px] font-bold uppercase text-muted-foreground">Shared Milestones</p>
              <p className="text-xl font-extrabold mt-0.5">{workspaceData?.milestones?.length || 0}</p>
            </Card>
            <Card className="p-3.5 border-border/70">
              <p className="text-[10px] font-bold uppercase text-muted-foreground">Unread Updates</p>
              <p className="text-xl font-extrabold text-primary mt-0.5">{unreadNotifCount}</p>
            </Card>
          </div>
        )}
        {loading ? (
          <div className="p-12 text-center text-xs text-muted-foreground">Loading your Client Portal...</div>
        ) : portalProjects.length === 0 ? (
          <Card className="p-12 text-center space-y-3">
            <Briefcase className="w-10 h-10 text-muted-foreground mx-auto opacity-40" />
            <h2 className="text-base font-bold">No Active Client Portal Projects</h2>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              You don&apos;t currently have active external client access to any projects, or an administrator suspended portal access.
            </p>
            {!isExternalClientOnly && (
              <Button size="sm" onClick={() => router.push('/dashboard')}>Return to Internal Workspace</Button>
            )}
          </Card>
        ) : error ? (
          <Card className="p-8 text-center space-y-2 border-destructive/20 bg-destructive/5 text-destructive text-xs">
            <AlertTriangle className="w-7 h-7 mx-auto" />
            <p className="font-semibold">{error}</p>
          </Card>
        ) : project ? (
          <>
            {/* Project Hero */}
            <Card className="p-6 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center text-white text-2xl shrink-0"
                    style={{ backgroundColor: project.color || brandColor }}
                  >
                    {project.icon || '📁'}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h1 className="text-xl font-extrabold">{project.name}</h1>
                      <Badge variant="outline" className="text-[10px]">{project.status}</Badge>
                      {perms.viewProgress && project.progressStatus && (
                        <Badge variant="secondary" className="text-[10px]">
                          {project.progressStatus.replace(/_/g, ' ')}
                        </Badge>
                      )}
                    </div>
                    {perms.viewOverview && project.description && (
                      <p className="text-xs text-muted-foreground max-w-2xl">
                        {project.description.replace(/<[^>]+>/g, ' ')}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground pt-1">
                      <span>Lead: <strong>{project.owner?.displayName || 'Project Lead'}</strong></span>
                      {perms.viewDeadlines && (project.startDate || project.dueDate) && (
                        <span className="flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {project.startDate ? new Date(project.startDate).toLocaleDateString() : 'TBD'} →{' '}
                          {project.dueDate ? new Date(project.dueDate).toLocaleDateString() : 'TBD'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {perms.viewProgress && project.progress !== null && (
                  <div className="w-full md:w-56 space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground font-semibold">Completion</span>
                      <span className="font-extrabold">{Math.round(project.progress)}%</span>
                    </div>
                    <div className="h-2.5 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${Math.round(project.progress)}%`, backgroundColor: project.color || brandColor }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Pending Approvals Callout */}
              {pendingApprovals.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
                    <FileCheck className="w-4 h-4 text-amber-600" />
                    <span>{pendingApprovals.length} deliverable(s) are waiting for your review & sign-off.</span>
                  </div>
                  <Button size="sm" onClick={() => setActiveTab('approvals')} className="h-7 text-xs">
                    Review Now
                  </Button>
                </div>
              )}

              {/* Permission-Driven Portal Tabs */}
              <div className="flex items-center gap-1 overflow-x-auto pt-2 border-t border-border">
                {[
                  { id: 'overview', label: 'Overview', icon: BarChart3, allowed: true },
                  {
                    id: 'approvals',
                    label: `Approvals (${approvals.length})`,
                    icon: FileCheck,
                    allowed: perms.approveDeliverables || perms.submitFeedback || approvals.length > 0,
                  },
                  {
                    id: 'tasks',
                    label: `Deliverables (${workspaceData.tasks?.length || 0})`,
                    icon: Layers,
                    allowed: perms.viewSharedTasks,
                  },
                  {
                    id: 'milestones',
                    label: `Milestones (${workspaceData.milestones?.length || 0})`,
                    icon: Flag,
                    allowed: perms.viewMilestones,
                  },
                  {
                    id: 'files',
                    label: `Files (${workspaceData.files?.length || 0})`,
                    icon: Paperclip,
                    allowed: perms.viewSharedFiles || perms.uploadFiles,
                  },
                  {
                    id: 'comments',
                    label: `Discussion (${workspaceData.comments?.length || 0})`,
                    icon: MessageSquare,
                    allowed: perms.addComments || (workspaceData.comments?.length || 0) > 0,
                  },
                  { id: 'settings', label: 'Notifications & Profile', icon: Settings, allowed: true },
                ]
                  .filter((t) => t.allowed)
                  .map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setActiveTab(t.id as PortalTab)}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap ${activeTab === t.id
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                          }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                {perms.viewSharedTasks && (project?.workspaceId || project?.workspace?.id) && (
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `/client-portal/reports?workspaceId=${encodeURIComponent(project?.workspaceId || project?.workspace?.id)}&name=${encodeURIComponent(project?.workspace?.name || '')}`,
                      )
                    }
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap text-muted-foreground hover:text-foreground hover:bg-muted/60"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Reports</span>
                  </button>
                )}
              </div>
            </Card>

            {/* OVERVIEW */}
            {activeTab === 'overview' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Card className="p-4 space-y-1">
                  <p className="text-[11px] font-bold uppercase text-muted-foreground">Shared Tasks</p>
                  <p className="text-2xl font-extrabold">
                    {workspaceData.stats?.completedSharedTasks || 0} / {workspaceData.stats?.totalSharedTasks || 0}
                  </p>
                  <p className="text-xs text-muted-foreground">Completed client-visible deliverables</p>
                </Card>
                <Card className="p-4 space-y-1">
                  <p className="text-[11px] font-bold uppercase text-muted-foreground">Awaiting Sign-Off</p>
                  <p className="text-2xl font-extrabold text-amber-600">{pendingApprovals.length}</p>
                  <p className="text-xs text-muted-foreground">Deliverables needing your decision</p>
                </Card>
                <Card className="p-4 space-y-1">
                  <p className="text-[11px] font-bold uppercase text-muted-foreground">Shared Files</p>
                  <p className="text-2xl font-extrabold">{workspaceData.stats?.sharedFilesCount || 0}</p>
                  <p className="text-xs text-muted-foreground">Documents & final exports available</p>
                </Card>

                {clientActionCenter && (project?.workspaceId || project?.workspace?.id) && (
                  <Card className="p-5 md:col-span-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-bold">Client Action Center</h3>
                        <p className="text-xs text-muted-foreground">
                          Deliverables awaiting review, feedback requests, and shared milestones
                        </p>
                      </div>
                      <Badge variant="secondary" className="text-[10px]">
                        {clientActionCenter.totalCount} action(s)
                      </Badge>
                    </div>
                    <SmartActionCenterWidget
                      data={clientActionCenter}
                      workspaceId={project?.workspaceId || project?.workspace?.id}
                      onMutated={() => loadSelectedWorkspace()}
                    />
                  </Card>
                )}

                <Card className="p-5 md:col-span-3 space-y-3">
                  <h3 className="text-sm font-bold">Recent Shared Updates</h3>
                  {(workspaceData.activity || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">No client-visible activity updates yet.</p>
                  ) : (
                    <div className="divide-y divide-border text-xs">
                      {workspaceData.activity.slice(0, 10).map((a: any) => (
                        <div key={a.id} className="py-2 flex items-center justify-between gap-2">
                          <span>
                            <strong>{a.actor?.displayName || 'Project Team'}</strong> {a.activityType.replace(/\./g, ' ')}
                            {a.newValue ? ` — ${a.newValue}` : ''}
                          </span>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {new Date(a.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            )}

            {/* APPROVALS */}
            {activeTab === 'approvals' && (
              <div className="space-y-3">
                {approvals.length === 0 ? (
                  <Card className="p-8 text-center text-xs text-muted-foreground">
                    No deliverables have been submitted for approval yet.
                  </Card>
                ) : (
                  approvals.map((app: any) => (
                    <Card key={app.id} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge variant="outline" className="text-[10px]">{app.entityType}</Badge>
                            <h3 className="text-sm font-bold">{app.title}</h3>
                            <Badge
                              variant={
                                app.status === 'APPROVED'
                                  ? 'secondary'
                                  : app.status === 'AWAITING_CLIENT_APPROVAL'
                                    ? 'outline'
                                    : 'destructive'
                              }
                              className="text-[10px]"
                            >
                              {app.status.replace(/_/g, ' ')}
                            </Badge>
                          </div>
                          {app.description && <p className="text-xs text-muted-foreground">{app.description}</p>}
                          <p className="text-[11px] text-muted-foreground">
                            Requested by {app.requester?.displayName || 'Team'} on {new Date(app.requestedAt).toLocaleDateString()}
                          </p>
                        </div>

                        {app.status === 'AWAITING_CLIENT_APPROVAL' && (perms.approveDeliverables || perms.submitFeedback) && (
                          <div className="flex flex-wrap gap-2 shrink-0">
                            {perms.approveDeliverables && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setDecidingApproval(app);
                                  setDecisionType('APPROVED');
                                  setDecisionFeedback('');
                                }}
                                className="h-8 text-xs gap-1"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                              </Button>
                            )}
                            {perms.submitFeedback && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setDecidingApproval(app);
                                  setDecisionType('CHANGES_REQUESTED');
                                  setDecisionFeedback('');
                                }}
                                className="h-8 text-xs gap-1"
                              >
                                <RotateCcw className="w-3.5 h-3.5" /> Request Changes
                              </Button>
                            )}
                            {perms.approveDeliverables && (
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  setDecidingApproval(app);
                                  setDecisionType('REJECTED');
                                  setDecisionFeedback('');
                                }}
                                className="h-8 text-xs gap-1"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Reject
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      {app.feedback && (
                        <div className="rounded-xl bg-muted/40 p-3 text-xs">
                          <strong>Latest Feedback:</strong> {app.feedback}
                        </div>
                      )}
                    </Card>
                  ))
                )}
              </div>
            )}

            {/* SHARED TASKS & REQUESTS */}
            {activeTab === 'tasks' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold">Shared Deliverables & Tasks</h3>
                  {perms.submitTaskRequests && (
                    <Button size="sm" onClick={() => setRequestOpen(true)} className="h-8 text-xs gap-1">
                      <Plus className="w-3.5 h-3.5" /> Submit Task Request
                    </Button>
                  )}
                </div>
                {(workspaceData.tasks || []).length === 0 ? (
                  <Card className="p-8 text-center text-xs text-muted-foreground">
                    No tasks are currently shared with clients.
                  </Card>
                ) : (
                  <div className="rounded-2xl border border-border bg-card divide-y divide-border">
                    {workspaceData.tasks.map((t: any) => (
                      <div key={t.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-muted-foreground">{t.taskKey}</span>
                            <span className="font-bold text-foreground">{t.title}</span>
                            {t.isClientRequest && <Badge variant="outline" className="text-[9px]">Client Request</Badge>}
                            {t.awaitingTeamApproval && t.status?.category !== 'CANCELLED' && (
                              <Badge variant="outline" className="text-[9px]">Waiting for the team to accept</Badge>
                            )}
                          </div>
                          {t.description && <p className="text-muted-foreground line-clamp-2">{t.description}</p>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {t.dueDate && (
                            <span className="font-mono text-muted-foreground">
                              Due {new Date(t.dueDate).toLocaleDateString()}
                            </span>
                          )}
                          <Badge variant="secondary" className="text-[10px]">{t.status?.name}</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* MILESTONES */}
            {activeTab === 'milestones' && (
              <div className="space-y-3">
                {(workspaceData.milestones || []).length === 0 ? (
                  <Card className="p-8 text-center text-xs text-muted-foreground">No milestones shared yet.</Card>
                ) : (
                  workspaceData.milestones.map((m: any) => (
                    <Card key={m.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Flag className="w-4 h-4 text-purple-500" />
                          <span className="font-bold text-sm">{m.title}</span>
                          <Badge variant="outline" className="text-[10px]">{m.status}</Badge>
                        </div>
                        {m.description && <p className="text-muted-foreground">{m.description}</p>}
                      </div>
                      <div className="text-right shrink-0">
                        {m.targetDate && <p className="font-mono text-muted-foreground">{new Date(m.targetDate).toLocaleDateString()}</p>}
                        {m.progress !== null && <p className="font-bold">{Math.round(m.progress)}%</p>}
                      </div>
                    </Card>
                  ))
                )}
              </div>
            )}

            {/* FILES */}
            {activeTab === 'files' && (
              <div className="space-y-4">
                {perms.uploadFiles && (
                  <div className="space-y-2">
                    <label className="flex items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border p-4 cursor-pointer hover:border-primary/50 text-xs text-muted-foreground hover:text-foreground">
                      <Upload className="w-4 h-4 text-primary" />
                      <span>Upload requested assets or feedback files to the team (max 25 MB)</span>
                      <input type="file" className="hidden" onChange={handleUploadPortalFile} />
                    </label>
                    {portalUploadProgress && (
                      <div className="rounded-xl border border-border bg-card p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="truncate font-medium">Uploading {portalUploadProgress.fileName}</span>
                          <span className="text-muted-foreground">{portalUploadProgress.percent}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-primary transition-all" style={{ width: `${portalUploadProgress.percent}%` }} />
                        </div>
                      </div>
                    )}
                    {failedPortalFile && !portalUploadProgress && (
                      <div className="flex justify-end">
                        <Button type="button" size="sm" variant="outline" onClick={() => void uploadPortalSelectedFile(failedPortalFile)} className="h-7 text-xs">
                          Retry failed upload ({failedPortalFile.name})
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="rounded-2xl border border-border bg-card divide-y divide-border">
                  {(workspaceData.files || []).length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">No files shared with you yet.</div>
                  ) : (
                    workspaceData.files.map((f: any) => (
                      <div key={f.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                        <div>
                          <p className="font-semibold">{f.originalFileName}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {Math.round((f.sizeBytes || 0) / 1024)} KB · Uploaded {new Date(f.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                        {perms.downloadFiles && f.downloadEnabled !== false && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => clientsApi.downloadPortalFile(selectedProjectId, f.id, f.originalFileName)}
                            className="h-7 text-xs gap-1"
                          >
                            <Download className="w-3.5 h-3.5" /> Download
                          </Button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* COMMENTS / DISCUSSIONS */}
            {activeTab === 'comments' && (
              <div className="space-y-4">
                {perms.addComments && (
                  <Card className="p-4">
                    <form onSubmit={handleAddComment} className="space-y-2.5">
                      <textarea
                        rows={3}
                        value={commentText}
                        onChange={(e) => setCommentText(e.target.value)}
                        placeholder="Write a message or feedback directly to the project team..."
                        className="w-full rounded-xl border border-border bg-input p-3 text-xs"
                      />
                      <div className="flex justify-end">
                        <Button type="submit" size="sm" isLoading={postingComment} disabled={!commentText.trim()} className="gap-1.5 text-xs">
                          <Send className="w-3.5 h-3.5" /> Send Message
                        </Button>
                      </div>
                    </form>
                  </Card>
                )}

                <div className="space-y-3">
                  {(workspaceData.comments || []).length === 0 ? (
                    <Card className="p-8 text-center text-xs text-muted-foreground">No client-visible discussions yet.</Card>
                  ) : (
                    workspaceData.comments.map((c: any) => (
                      <Card key={c.id} className="p-4 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Avatar name={c.author?.displayName || 'U'} size="sm" className="h-5 w-5" />
                            <span className="font-bold">{c.author?.displayName || 'Team'}</span>
                          </div>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {new Date(c.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap">{c.content}</p>
                      </Card>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* SETTINGS */}
            {activeTab === 'settings' && (
              <Card className="p-5 space-y-4 text-xs max-w-xl">
                <h3 className="text-sm font-bold">Client Profile & Project Notification Preferences</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold block mb-1">Your Display Name</label>
                    <Input value={profileName} onChange={(e) => setProfileName(e.target.value)} />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Contact Email</label>
                    <Input type="email" value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Project Update Cadence</label>
                  <select
                    value={prefFreq}
                    onChange={(e) => setPrefFreq(e.target.value)}
                    className="w-full h-9 rounded-xl border border-border bg-input px-3"
                  >
                    <option value="INSTANT">Instant Alerts</option>
                    <option value="IMPORTANT_ONLY">Approvals & Milestones Only</option>
                    <option value="DAILY_SUMMARY">Daily Digest</option>
                    <option value="WEEKLY_SUMMARY">Weekly Digest</option>
                  </select>
                </div>
                <div className="flex flex-wrap gap-5">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={prefEmail} onChange={(e) => setPrefEmail(e.target.checked)} />
                    <span>Receive email notifications</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={prefWhatsapp} onChange={(e) => setPrefWhatsapp(e.target.checked)} />
                    <span>Receive WhatsApp project updates</span>
                  </label>
                </div>
                <Button size="sm" onClick={handleSavePortalSettings} isLoading={savingPref}>
                  Save Portal Settings
                </Button>
              </Card>
            )}
          </>
        ) : null}
      </main>

      {/* Submit Task Request Modal */}
      <Dialog open={requestOpen} onOpenChange={(o) => !o && setRequestOpen(false)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">Submit Task Request</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmitTaskRequest} className="space-y-3 mt-3 text-xs">
            <div>
              <label className="font-semibold block mb-1">Request Title *</label>
              <Input value={reqTitle} onChange={(e) => setReqTitle(e.target.value)} required placeholder="e.g., Update hero banner copy" />
            </div>
            <div>
              <label className="font-semibold block mb-1">Details</label>
              <textarea
                rows={3}
                value={reqDesc}
                onChange={(e) => setReqDesc(e.target.value)}
                placeholder="Describe what you need..."
                className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Priority</label>
                <select value={reqPriority} onChange={(e) => setReqPriority(e.target.value)} className="w-full h-9 rounded-xl border border-border bg-input px-2.5">
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Target Date</label>
                <input type="date" value={reqDueDate} onChange={(e) => setReqDueDate(e.target.value)} className="w-full h-9 rounded-xl border border-border bg-input px-2.5" />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setRequestOpen(false)}>Cancel</Button>
              <Button type="submit" size="sm">Submit Request</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Approval Decision Modal */}
      <Dialog open={Boolean(decidingApproval)} onOpenChange={(o) => !o && setDecidingApproval(null)} className="max-w-md">
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-base">
              {decisionType === 'APPROVED'
                ? 'Approve Deliverable'
                : decisionType === 'CHANGES_REQUESTED'
                  ? 'Request Changes'
                  : 'Reject Deliverable'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleConfirmDecision} className="space-y-3 mt-3 text-xs">
            <p className="font-semibold">{decidingApproval?.title}</p>
            <div>
              <label className="font-semibold block mb-1">
                {decisionType === 'APPROVED' ? 'Optional Sign-Off Comment' : 'Required Feedback / Change Notes'}
              </label>
              <textarea
                rows={3}
                required={decisionType !== 'APPROVED'}
                value={decisionFeedback}
                onChange={(e) => setDecisionFeedback(e.target.value)}
                placeholder="Write clear review notes for the project team..."
                className="w-full rounded-xl border border-border bg-input p-2.5 text-xs"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" size="sm" onClick={() => setDecidingApproval(null)}>Cancel</Button>
              <Button
                type="submit"
                size="sm"
                variant={decisionType === 'REJECTED' ? 'destructive' : 'primary'}
              >
                Confirm {decisionType.replace(/_/g, ' ')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ClientPortalPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-xs">Loading Client Portal...</div>}>
      <ClientPortalContent />
    </Suspense>
  );
}
