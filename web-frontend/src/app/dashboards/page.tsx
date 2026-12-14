'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Globe,
  LayoutDashboard,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  dashboardsApi,
  Dashboard,
  CreateWidgetDto,
} from '@/lib/api/dashboards.api';
import {
  canCreatePersonalDashboard,
  canCreateSharedDashboard,
  canMutateCustomDashboard,
  isSharedCustomDashboard,
  partitionCustomDashboards,
} from '@/lib/workspace/custom-dashboard-permissions';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { cn } from '@/lib/utils';

export default function DashboardsPage() {
  const { user } = useAuth();
  const {
    activeWorkspace,
    activeWorkspaceId,
    activePermissionMatrix,
    hasResolvedContext,
    isLoading: workspaceLoading,
    isSwitching,
    isExternalClientOnly,
    hasPermission,
    refreshContext,
  } = useWorkspace();

  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [currentDashboard, setCurrentDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newVisibility, setNewVisibility] = useState<'PRIVATE' | 'WORKSPACE'>('PRIVATE');
  const [creatingDashboard, setCreatingDashboard] = useState(false);

  const [showAddWidgetModal, setShowAddWidgetModal] = useState(false);
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetType, setWidgetType] = useState<'KPI_CARD' | 'BAR_CHART' | 'DONUT_CHART' | 'APPROVAL_QUEUE'>('KPI_CARD');

  const contextSettled =
    hasResolvedContext &&
    !workspaceLoading &&
    !isSwitching &&
    Boolean(activeWorkspaceId) &&
    !isExternalClientOnly;

  const isGuest =
    (activePermissionMatrix?.memberType || activePermissionMatrix?.role?.key || '').toUpperCase() ===
    'GUEST';

  const isPersonalWorkspace = (activeWorkspace?.type || '').toUpperCase() === 'PERSONAL';

  const canReadCustomDashboards =
    contextSettled &&
    !isGuest &&
    (hasPermission('dashboard.view') || hasPermission('dashboard.manage'));

  const canCreatePersonal = canCreatePersonalDashboard({
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    hasPermission,
  });

  const canCreateShared = canCreateSharedDashboard({
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    workspaceType: activeWorkspace?.type,
    hasPermission,
  });

  const canEditCurrent = canMutateCustomDashboard({
    dashboard: currentDashboard,
    currentUserId: user?.id,
    hasResolvedContext: contextSettled,
    isGuest,
    isExternalClientOnly,
    hasPermission,
  });

  const { personalDashboards, sharedDashboards } = useMemo(
    () => partitionCustomDashboards(dashboards, user?.id),
    [dashboards, user?.id],
  );

  const selectDashboard = useCallback(
    async (dashboardId: string) => {
      if (!activeWorkspaceId) return;
      try {
        setError(null);
        const full = await dashboardsApi.getDashboard(activeWorkspaceId, dashboardId);
        setCurrentDashboard(full);
      } catch (err: any) {
        if (err?.status === 403 || err?.statusCode === 403) {
          void refreshContext();
        }
        setError(err?.message || 'Unable to open the selected dashboard.');
      }
    },
    [activeWorkspaceId, refreshContext],
  );

  const loadDashboards = useCallback(async () => {
    if (!contextSettled || !activeWorkspaceId || !canReadCustomDashboards) {
      setDashboards([]);
      setCurrentDashboard(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const list = await dashboardsApi.listDashboards(activeWorkspaceId);
      const safeList = Array.isArray(list) ? list : [];
      setDashboards(safeList);
      if (safeList.length > 0) {
        const preferred =
          (currentDashboard && safeList.find((d) => d.id === currentDashboard.id)) || safeList[0];
        const full = await dashboardsApi.getDashboard(activeWorkspaceId, preferred.id);
        setCurrentDashboard(full);
      } else {
        setCurrentDashboard(null);
      }
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Failed to load custom dashboards.');
      setDashboards([]);
      setCurrentDashboard(null);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, contextSettled, canReadCustomDashboards, refreshContext]);

  useEffect(() => {
    void loadDashboards();
  }, [loadDashboards]);

  const handleOpenCreateModal = (defaultVisibility: 'PRIVATE' | 'WORKSPACE') => {
    setNewName('');
    setNewDescription('');
    setNewVisibility(defaultVisibility === 'WORKSPACE' && canCreateShared ? 'WORKSPACE' : 'PRIVATE');
    setShowCreateModal(true);
  };

  const handleCreateDashboard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !newName.trim()) return;
    if (newVisibility === 'WORKSPACE' && !canCreateShared) return;
    if (newVisibility === 'PRIVATE' && !canCreatePersonal) return;

    try {
      setCreatingDashboard(true);
      setError(null);
      const created = await dashboardsApi.createDashboard(activeWorkspaceId, {
        name: newName.trim(),
        description: newDescription.trim() || undefined,
        visibility: newVisibility,
        scopeType: newVisibility === 'PRIVATE' ? 'PERSONAL' : 'WORKSPACE',
        isDefault: false,
      });
      setShowCreateModal(false);
      const full = await dashboardsApi.getDashboard(activeWorkspaceId, created.id);
      setDashboards((prev) => [full, ...prev.filter((d) => d.id !== full.id)]);
      setCurrentDashboard(full);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to create dashboard.');
    } finally {
      setCreatingDashboard(false);
    }
  };

  const handleDeleteCurrentDashboard = async () => {
    if (!activeWorkspaceId || !currentDashboard || !canEditCurrent) return;
    try {
      setError(null);
      await dashboardsApi.deleteDashboard(activeWorkspaceId, currentDashboard.id);
      const remaining = dashboards.filter((d) => d.id !== currentDashboard.id);
      setDashboards(remaining);
      if (remaining.length > 0) {
        await selectDashboard(remaining[0].id);
      } else {
        setCurrentDashboard(null);
      }
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to delete dashboard.');
    }
  };

  const handleAddWidget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !currentDashboard || !widgetTitle.trim() || !canEditCurrent) return;

    try {
      setError(null);
      const widgetPayload: CreateWidgetDto = {
        title: widgetTitle.trim(),
        widgetType,
        config: {},
      };
      await dashboardsApi.addWidget(activeWorkspaceId, currentDashboard.id, widgetPayload);
      setShowAddWidgetModal(false);
      setWidgetTitle('');
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to add widget.');
    }
  };

  const handleRemoveWidget = async (widgetId: string) => {
    if (!activeWorkspaceId || !currentDashboard || !canEditCurrent) return;
    try {
      setError(null);
      await dashboardsApi.removeWidget(activeWorkspaceId, currentDashboard.id, widgetId);
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
    } catch (err: any) {
      if (err?.status === 403 || err?.statusCode === 403) {
        void refreshContext();
      }
      setError(err?.message || 'Unable to remove widget.');
    }
  };

  if (!contextSettled) {
    return (
      <div className="p-6 space-y-4">
        <Skeleton className="h-12 w-72 rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <LayoutDashboard className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              {currentDashboard?.name || 'Custom dashboards'}
            </h1>
            {currentDashboard && (
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                  isSharedCustomDashboard(currentDashboard)
                    ? 'border-primary/25 bg-primary/10 text-primary'
                    : 'border-border bg-muted text-muted-foreground',
                )}
              >
                {isSharedCustomDashboard(currentDashboard) ? (
                  <>
                    <Globe className="h-3 w-3" strokeWidth={1.5} />
                    <span>{canEditCurrent ? 'Shared workspace' : 'Shared · Read only'}</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3 w-3" strokeWidth={1.5} />
                    <span>Personal</span>
                  </>
                )}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Separate your private metric boards from workspace-wide shared executive dashboards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void loadDashboards()} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
            Refresh
          </Button>
          {(canCreatePersonal || canCreateShared) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleOpenCreateModal('PRIVATE')}
              className="gap-1.5 text-xs"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              New dashboard
            </Button>
          )}
          {currentDashboard && canEditCurrent && (
            <>
              <Button
                size="sm"
                onClick={() => setShowAddWidgetModal(true)}
                className="gap-1.5 text-xs"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
                Add widget
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleDeleteCurrentDashboard()}
                className="gap-1.5 text-xs text-destructive hover:text-destructive"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                Delete
              </Button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Personal vs Shared Workspace Dashboards Switcher */}
      {(personalDashboards.length > 0 || (!isPersonalWorkspace && sharedDashboards.length > 0)) && (
        <div className={cn('grid grid-cols-1 gap-4', !isPersonalWorkspace && 'md:grid-cols-2')}>
          <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Lock className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Personal dashboards</span>
                <span className="font-mono text-muted-foreground tabular-nums">({personalDashboards.length})</span>
              </div>
              {canCreatePersonal && (
                <button
                  type="button"
                  onClick={() => handleOpenCreateModal('PRIVATE')}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  + New personal
                </button>
              )}
            </div>
            {personalDashboards.length === 0 ? (
              <p className="text-xs text-muted-foreground">No private dashboards yet.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {personalDashboards.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void selectDashboard(d.id)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      currentDashboard?.id === d.id
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-surface-hover',
                    )}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {!isPersonalWorkspace && (
          <div className="rounded-xl border border-border bg-surface p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Globe className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.5} />
                <span>Shared workspace dashboards</span>
                <span className="font-mono text-muted-foreground tabular-nums">({sharedDashboards.length})</span>
              </div>
              {canCreateShared ? (
                <button
                  type="button"
                  onClick={() => handleOpenCreateModal('WORKSPACE')}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  + New shared
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground">Managed by admins</span>
              )}
            </div>
            {sharedDashboards.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {canCreateShared
                  ? 'No shared workspace dashboards yet.'
                  : 'No shared workspace dashboards published yet.'}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {sharedDashboards.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void selectDashboard(d.id)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      currentDashboard?.id === d.id
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-foreground hover:bg-surface-hover',
                    )}
                  >
                    {d.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : !currentDashboard ? (
        <EmptyStatePanel
          variant="reports"
          title="No custom dashboards yet"
          description={
            canCreateShared
              ? 'Create a personal board for your own tracking or publish a shared dashboard for your workspace.'
              : 'Create a personal dashboard to track your own metrics. Shared workspace dashboards require dashboard management permission.'
          }
          action={
            canCreatePersonal || canCreateShared ? (
              <div className="flex flex-wrap justify-center gap-2">
                {canCreatePersonal && (
                  <Button size="sm" variant="outline" onClick={() => handleOpenCreateModal('PRIVATE')}>
                    <Lock className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Create personal dashboard
                  </Button>
                )}
                {canCreateShared && (
                  <Button size="sm" onClick={() => handleOpenCreateModal('WORKSPACE')}>
                    <Globe className="w-3.5 h-3.5" strokeWidth={1.5} />
                    Create shared dashboard
                  </Button>
                )}
              </div>
            ) : undefined
          }
        />
      ) : currentDashboard.widgets.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl p-12 text-center max-w-sm mx-auto space-y-3 bg-surface">
          <p className="text-xs text-muted-foreground">
            {canEditCurrent
              ? 'No widgets configured on this dashboard.'
              : 'This shared dashboard has no widgets yet.'}
          </p>
          {canEditCurrent && (
            <Button size="sm" onClick={() => setShowAddWidgetModal(true)} className="text-xs gap-1.5">
              <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
              Add first widget
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {currentDashboard.widgets.map((widget) => (
            <div
              key={widget.id}
              className="border border-border bg-surface rounded-xl p-5 shadow-card space-y-3 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between border-b border-border pb-2.5">
                <span className="font-medium text-xs tracking-tight text-foreground">
                  {widget.title}
                </span>
                {canEditCurrent && (
                  <button
                    type="button"
                    aria-label={`Remove ${widget.title}`}
                    onClick={() => void handleRemoveWidget(widget.id)}
                    className="text-muted-foreground hover:text-destructive p-1 rounded-md transition-colors duration-150"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              <div className="flex-1 flex items-center justify-center py-4">
                {widget.widgetType === 'KPI_CARD' ? (
                  <div className="text-center space-y-1">
                    <div className="text-3xl font-medium tabular-nums text-foreground">
                      {widget.data?.count ?? 0}
                    </div>
                    <div className="text-xs text-muted-foreground">Active workspace tasks</div>
                  </div>
                ) : widget.widgetType === 'DONUT_CHART' ? (
                  <div className="w-full space-y-2 text-xs">
                    {Object.entries(widget.data?.categories || {}).map(([cat, cnt]) => (
                      <div key={cat} className="flex justify-between items-center text-xs">
                        <span className="text-muted-foreground">{cat}</span>
                        <span className="font-mono font-medium tabular-nums text-foreground">
                          {String(cnt ?? 0)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : widget.widgetType === 'BAR_CHART' ? (
                  <div className="w-full space-y-2 text-xs">
                    {Object.entries(widget.data?.priorities || {}).map(([prio, cnt]) => (
                      <div key={prio} className="flex justify-between items-center text-xs">
                        <span className="text-muted-foreground">{prio}</span>
                        <span className="font-mono font-medium tabular-nums text-foreground">
                          {String(cnt ?? 0)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-muted-foreground">
                    Connected to workspace data stream
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Dashboard Modal */}
      <Dialog
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title="New custom dashboard"
        className="max-w-sm"
      >
        <form onSubmit={handleCreateDashboard} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1.5">Dashboard name</label>
            <input
              type="text"
              required
              placeholder="e.g., Weekly Execution Focus"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Description (optional)</label>
            <input
              type="text"
              placeholder="Short summary of metrics tracked here"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Visibility</label>
            <div className="grid grid-cols-1 gap-2">
              {canCreatePersonal && (
                <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="visibility"
                    value="PRIVATE"
                    checked={newVisibility === 'PRIVATE'}
                    onChange={() => setNewVisibility('PRIVATE')}
                    className="mt-0.5 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block font-medium text-foreground">Personal (only you)</span>
                    <span className="block text-muted-foreground">Visible and editable only by you.</span>
                  </span>
                </label>
              )}
              {canCreateShared ? (
                <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="visibility"
                    value="WORKSPACE"
                    checked={newVisibility === 'WORKSPACE'}
                    onChange={() => setNewVisibility('WORKSPACE')}
                    className="mt-0.5 accent-[var(--primary)]"
                  />
                  <span>
                    <span className="block font-medium text-foreground">Shared workspace</span>
                    <span className="block text-muted-foreground">Visible across workspace members; managed with dashboard.manage.</span>
                  </span>
                </label>
              ) : (
                <p className="rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
                  Shared workspace dashboards require dashboard management permission (`dashboard.manage`).
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button type="button" variant="outline" size="sm" onClick={() => setShowCreateModal(false)}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={creatingDashboard}>
              Create dashboard
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Add Widget Modal */}
      <Dialog
        isOpen={showAddWidgetModal && canEditCurrent}
        onClose={() => setShowAddWidgetModal(false)}
        title="Add dashboard widget"
        className="max-w-sm"
      >
        <form onSubmit={handleAddWidget} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-foreground mb-1.5">Widget title</label>
            <input
              type="text"
              required
              placeholder="e.g., Open Tasks KPI"
              value={widgetTitle}
              onChange={(e) => setWidgetTitle(e.target.value)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div>
            <label className="block font-medium text-foreground mb-1.5">Widget type</label>
            <select
              value={widgetType}
              onChange={(e) => setWidgetType(e.target.value as any)}
              className="w-full h-9 bg-input border border-input-border rounded-lg px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="KPI_CARD">KPI Metric Card</option>
              <option value="BAR_CHART">Priority Breakdown Bar</option>
              <option value="DONUT_CHART">Status Category Donut</option>
              <option value="APPROVAL_QUEUE">Approval Queue Feed</option>
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowAddWidgetModal(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm">
              Add widget
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
