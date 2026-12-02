'use client';

import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Plus,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  dashboardsApi,
  Dashboard,
  DashboardWidget,
  CreateWidgetDto,
} from '@/lib/api/dashboards.api';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';

export default function DashboardsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const [dashboards, setDashboards] = useState<Dashboard[]>([]);
  const [currentDashboard, setCurrentDashboard] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAddWidgetModal, setShowAddWidgetModal] = useState(false);
  const [widgetTitle, setWidgetTitle] = useState('');
  const [widgetType, setWidgetType] = useState<any>('KPI_CARD');

  const loadDashboards = async () => {
    if (!activeWorkspaceId) return;
    try {
      setLoading(true);
      const list = await dashboardsApi.listDashboards(activeWorkspaceId);
      setDashboards(list);
      if (list.length > 0) {
        const full = await dashboardsApi.getDashboard(activeWorkspaceId, list[0].id);
        setCurrentDashboard(full);
      } else {
        // Auto-create default overview dashboard
        const created = await dashboardsApi.createDashboard(activeWorkspaceId, {
          name: 'Main Executive Dashboard',
          isDefault: true,
        });
        setCurrentDashboard(created);
      }
    } catch (err) {
      console.error('Failed to load dashboards', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboards();
  }, [activeWorkspaceId]);

  const handleAddWidget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !currentDashboard || !widgetTitle.trim()) return;

    try {
      const widgetPayload: CreateWidgetDto = {
        title: widgetTitle.trim(),
        widgetType,
        config: {},
      };
      await dashboardsApi.addWidget(activeWorkspaceId, currentDashboard.id, widgetPayload);
      setShowAddWidgetModal(false);
      setWidgetTitle('');
      // Reload dashboard
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
    } catch (err) {
      console.error('Failed to add widget', err);
    }
  };

  const handleRemoveWidget = async (widgetId: string) => {
    if (!activeWorkspaceId || !currentDashboard) return;
    try {
      await dashboardsApi.removeWidget(activeWorkspaceId, currentDashboard.id, widgetId);
      const updated = await dashboardsApi.getDashboard(activeWorkspaceId, currentDashboard.id);
      setCurrentDashboard(updated);
    } catch (err) {
      console.error('Failed to delete widget', err);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background text-foreground p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <LayoutDashboard className="w-5 h-5 text-muted-foreground" strokeWidth={1.5} />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              {currentDashboard?.name || 'Custom dashboards'}
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Personalize your workspace overview with KPI cards, chart summaries, and approval feeds.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadDashboards} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.5} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => setShowAddWidgetModal(true)}
            className="gap-1.5 text-xs"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            Add widget
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Loading dashboard metrics...
        </div>
      ) : !currentDashboard || currentDashboard.widgets.length === 0 ? (
        <div className="border border-dashed border-border rounded-xl p-12 text-center max-w-sm mx-auto space-y-3 bg-surface">
          <p className="text-xs text-muted-foreground">No widgets configured on this dashboard.</p>
          <Button size="sm" onClick={() => setShowAddWidgetModal(true)} className="text-xs gap-1.5">
            <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
            Add first widget
          </Button>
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
                <button
                  type="button"
                  aria-label={`Remove ${widget.title}`}
                  onClick={() => handleRemoveWidget(widget.id)}
                  className="text-muted-foreground hover:text-destructive p-1 rounded-md transition-colors duration-150"
                >
                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                </button>
              </div>

              {/* Widget Data Rendering */}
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

      {/* Add Widget Modal */}
      <Dialog
        isOpen={showAddWidgetModal}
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
              onChange={(e) => setWidgetType(e.target.value)}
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
