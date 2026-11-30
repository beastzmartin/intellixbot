'use client';

import React, { useState, useEffect } from 'react';
import {
  LayoutDashboard,
  Plus,
  Trash2,
  BarChart2,
  CheckSquare,
  Sparkles,
  PieChart,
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
import { cn } from '@/lib/utils';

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
            <div className="p-2 bg-primary/10 text-primary rounded-xl">
              <LayoutDashboard className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold tracking-tight">
              {currentDashboard?.name || 'Custom Executive Dashboards'}
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Personalize your workspace overview with customizable KPI cards, chart summaries, and approval feeds.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadDashboards} className="gap-1.5 text-xs">
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => setShowAddWidgetModal(true)}
            className="gap-1.5 text-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Widget
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center p-12 text-sm text-muted-foreground">
          Loading dashboard metrics...
        </div>
      ) : !currentDashboard || currentDashboard.widgets.length === 0 ? (
        <div className="border border-dashed border-border rounded-2xl p-12 text-center max-w-sm mx-auto space-y-3">
          <p className="text-xs text-muted-foreground">No widgets configured on this dashboard.</p>
          <Button size="sm" onClick={() => setShowAddWidgetModal(true)} className="text-xs gap-1">
            <Plus className="w-3.5 h-3.5" />
            Add First Widget
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {currentDashboard.widgets.map((widget) => (
            <div
              key={widget.id}
              className="border border-border/80 bg-card rounded-2xl p-5 shadow-xs space-y-3 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between border-b border-border/60 pb-2">
                <span className="font-semibold text-xs tracking-tight">{widget.title}</span>
                <button
                  onClick={() => handleRemoveWidget(widget.id)}
                  className="text-muted-foreground hover:text-rose-500 p-1 rounded"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Widget Data Rendering */}
              <div className="flex-1 flex items-center justify-center py-4">
                {widget.widgetType === 'KPI_CARD' ? (
                  <div className="text-center space-y-1">
                    <div className="text-3xl font-extrabold text-primary">
                      {widget.data?.count ?? 0}
                    </div>
                    <div className="text-[11px] text-muted-foreground">Active Workspace Tasks</div>
                  </div>
                ) : widget.widgetType === 'DONUT_CHART' ? (
                  <div className="w-full space-y-2 text-xs">
                    {Object.entries(widget.data?.categories || {}).map(([cat, cnt]) => (
                      <div key={cat} className="flex justify-between items-center text-[11px]">
                        <span className="text-muted-foreground">{cat}</span>
                        <span className="font-mono font-bold">{cnt as any}</span>
                      </div>
                    ))}
                  </div>
                ) : widget.widgetType === 'BAR_CHART' ? (
                  <div className="w-full space-y-2 text-xs">
                    {Object.entries(widget.data?.priorities || {}).map(([prio, cnt]) => (
                      <div key={prio} className="flex justify-between items-center text-[11px]">
                        <span className="text-muted-foreground">{prio}</span>
                        <span className="font-mono font-bold">{cnt as any}</span>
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
      {showAddWidgetModal && (
        <div className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-sm p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-semibold text-sm">Add Dashboard Widget</h3>
              <button
                onClick={() => setShowAddWidgetModal(false)}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAddWidget} className="space-y-4">
              <div>
                <label className="block font-medium mb-1">Widget Title</label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Open Tasks KPI"
                  value={widgetTitle}
                  onChange={(e) => setWidgetTitle(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="block font-medium mb-1">Widget Type</label>
                <select
                  value={widgetType}
                  onChange={(e) => setWidgetType(e.target.value)}
                  className="w-full bg-background border border-border rounded-lg px-3 py-2 text-xs outline-none"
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
                  Add Widget
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
