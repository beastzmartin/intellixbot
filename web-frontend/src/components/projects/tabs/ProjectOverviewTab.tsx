'use client';

import React, { useEffect, useState } from 'react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Flag,
  Users,
  BarChart3,
  TrendingUp,
  Activity,
  Briefcase,
  MessageSquare,
  Paperclip,
  FileCheck,
  Building2,
  ArrowRight,
  Plus,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Avatar } from '@/components/ui/Avatar';
import { projectsApi, Project } from '@/lib/api/projects.api';

interface ProjectOverviewTabProps {
  project: Project;
  onSelectTask?: (taskId: string) => void;
  onNavigate?: (tab: string, subTarget?: string) => void;
  onQuickAction?: (action: 'add-task' | 'add-member' | 'add-client' | 'add-milestone') => void;
}

export function ProjectOverviewTab({
  project,
  onSelectTask,
  onNavigate,
  onQuickAction,
}: ProjectOverviewTabProps) {
  const { hasPermission } = useWorkspace();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    projectsApi
      .getOverview(project.id)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [project.id, project.progress, project.progressStatus, project.status, project.updatedAt]);

  if (loading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="h-32 rounded-xl bg-muted/40 animate-pulse" />
        ))}
      </div>
    );
  }

  if (!data) {
    return <div className="p-8 text-center text-xs text-muted-foreground">Unable to load project overview.</div>;
  }

  const summary = data?.summary || {};
  const {
    charts = {},
    upcomingDeadlines = [],
    recentActivities = [],
    connectedClients = [],
    recentComments = [],
    recentFiles = [],
  } = data || {};

  const isBrandNewEmpty =
    (summary.totalTasks || 0) === 0 &&
    (summary.totalMilestones || 0) === 0 &&
    (summary.clientCount || 0) === 0;

  const kpiCards = [
    {
      label: 'Overall Progress',
      value: `${Math.round(summary.progress || 0)}%`,
      sub: `${(summary.progressStatus || 'IN_PROGRESS').replace(/_/g, ' ')} · ${summary.progressCalculationMode || 'AUTOMATIC'}`,
      icon: TrendingUp,
      color: 'text-primary',
      onClick: () => onNavigate?.('tasks'),
    },
    {
      label: 'Total / Done Tasks',
      value: `${summary.completedTasks || 0} / ${summary.totalTasks || 0}`,
      sub: `${summary.inProgressTasks || 0} in progress · ${summary.pendingTasks || 0} pending`,
      icon: CheckCircle2,
      color: 'text-emerald-500',
      onClick: () => onNavigate?.('tasks'),
    },
    {
      label: 'Overdue Tasks',
      value: summary.overdueTasks || 0,
      sub: `${summary.upcomingTasks || 0} due in 14d`,
      icon: AlertTriangle,
      color: (summary.overdueTasks || 0) > 0 ? 'text-destructive' : 'text-muted-foreground',
      onClick: () => onNavigate?.('tasks', 'overdue'),
    },
    {
      label: 'Awaiting Approval',
      value: (summary.awaitingApprovalTasks || 0) + (summary.pendingClientApprovals || 0),
      sub: `${summary.pendingClientApprovals || 0} client · ${summary.awaitingApprovalTasks || 0} task sign-offs`,
      icon: FileCheck,
      color: 'text-amber-500',
      onClick: () => onNavigate?.('people', 'clients'),
    },
    {
      label: 'Milestones',
      value: `${summary.completedMilestones || 0}/${summary.totalMilestones || 0}`,
      sub: 'Deliverables achieved',
      icon: Flag,
      color: 'text-purple-500',
      onClick: () => onNavigate?.('milestones'),
    },
    {
      label: 'Team & Clients',
      value: `${summary.memberCount} / ${summary.clientCount || 0}`,
      sub: `${summary.departmentCount} departments connected`,
      icon: Users,
      color: 'text-info',
      onClick: () => onNavigate?.('people', 'team'),
    },
    {
      label: 'Time Tracked',
      value: `${summary.actualWorkingHours || 0}h`,
      sub: `Est: ${summary.estimatedWorkingHours || 0}h`,
      icon: Clock,
      color: 'text-foreground',
      onClick: () => onNavigate?.('tasks'),
    },
  ];

  const maxTrend = Math.max(
    1,
    ...(charts?.completionTrends || []).map((t: any) => Math.max(t.completed, t.created)),
  );

  return (
    <div className="space-y-6">
      {/* Guided onboarding empty state for brand new projects */}
      {isBrandNewEmpty && (
        <Card className="p-5 bg-primary/5 border-primary/20 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-foreground">Welcome to your new project workspace!</h3>
            <p className="text-xs text-muted-foreground mt-1">
              Get started in seconds by adding team members, assigning a department, creating milestones, or inviting a client.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => onQuickAction?.('add-task')} className="h-8 text-xs gap-1">
              <Plus className="w-3.5 h-3.5" /> Add Task
            </Button>
            <Button size="sm" variant="outline" onClick={() => onQuickAction?.('add-member')} className="h-8 text-xs gap-1">
              <Users className="w-3.5 h-3.5" /> Add Members
            </Button>
            <Button size="sm" variant="outline" onClick={() => onQuickAction?.('add-client')} className="h-8 text-xs gap-1">
              <Briefcase className="w-3.5 h-3.5" /> Invite Client
            </Button>
          </div>
        </Card>
      )}

      {/* Project Summary Bar (Description + Owner + Dates) */}
      <Card className="p-5 bg-surface border border-border rounded-xl flex flex-col lg:flex-row lg:items-start justify-between gap-5">
        <div className="space-y-1.5 flex-1">
          <div className="text-xs font-semibold text-foreground">Project brief</div>
          <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
            {project.description
              ? project.description.replace(/<[^>]+>/g, ' ').trim()
              : 'No project description added yet. Use Edit details or Settings to describe project goals.'}
          </p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 shrink-0 border-t lg:border-t-0 lg:border-l border-border pt-3 lg:pt-0 lg:pl-5 text-xs">
          <div>
            <span className="text-[11px] font-medium text-muted-foreground block mb-1">Owner</span>
            <div className="flex items-center gap-1.5">
              <Avatar name={project.owner?.displayName || 'O'} size="sm" className="h-5 w-5" />
              <span className="font-medium text-foreground">{project.owner?.displayName || 'Owner'}</span>
            </div>
          </div>
          <div>
            <span className="text-[11px] font-medium text-muted-foreground block mb-1">Start date</span>
            <span className="font-mono font-medium tabular-nums text-foreground">
              {project.startDate ? new Date(project.startDate).toLocaleDateString() : 'Not set'}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-medium text-muted-foreground block mb-1">Due date</span>
            <span className="font-mono font-medium tabular-nums text-foreground">
              {project.dueDate ? new Date(project.dueDate).toLocaleDateString() : 'Not set'}
            </span>
          </div>
        </div>
      </Card>

      {/* Interactive KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <Card
              key={card.label}
              onClick={card.onClick}
              className="p-3.5 bg-surface border border-border rounded-xl cursor-pointer hover:border-primary/50 transition-colors"
            >
              <div className="flex items-center justify-between text-muted-foreground mb-1">
                <span className="text-[11px] font-medium truncate">{card.label}</span>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${card.color}`} />
              </div>
              <p className={`text-lg font-semibold font-mono tabular-nums ${card.color}`}>{card.value}</p>
              <p className="text-[10.5px] text-muted-foreground truncate mt-0.5">{card.sub}</p>
            </Card>
          );
        })}
      </div>

      {/* Charts + Connected People/Clients Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Task Status Distribution */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-primary" />
              <span>Tasks by Status</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('tasks')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">
              View <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {charts?.statusDistribution?.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No active tasks in project yet.</p>
          ) : (
            <div className="space-y-2.5">
              {charts.statusDistribution.map((s: any) => {
                const pct = summary.totalTasks > 0 ? Math.round((s.count / summary.totalTasks) * 100) : 0;
                return (
                  <div key={s.name} onClick={() => onNavigate?.('tasks')} className="cursor-pointer space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-foreground">{s.name}</span>
                      <span className="font-semibold text-muted-foreground">{s.count} ({pct}%)</span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: s.color || '#4f46e5' }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        {/* Assigned Departments & Team */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-primary" />
              <span>Departments & Team</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('people', 'team')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">
              Manage <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {charts?.departmentContribution?.length > 0 && (
            <div className="space-y-2">
              {charts.departmentContribution.map((dc: any) => (
                <div key={dc.departmentId} onClick={() => onNavigate?.('people', 'team')} className="cursor-pointer space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold">{dc.name}</span>
                    <span className="text-muted-foreground">{dc.completedTasks}/{dc.totalTasks} tasks</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${dc.completionRate}%`, backgroundColor: dc.color || '#4f46e5' }} />
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-border flex flex-wrap gap-2">
            {(project.members || []).slice(0, 6).map((m) => (
              <div key={m.userId} className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-muted/50 text-[11px]">
                <Avatar name={m.user?.displayName || 'M'} size="sm" className="h-4 w-4" />
                <span>{m.user?.displayName || 'Member'}</span>
              </div>
            ))}
            {(project.members || []).length === 0 && (
              <p className="text-xs text-muted-foreground">No additional team members added yet.</p>
            )}
          </div>
        </Card>

        {/* Connected Clients */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Briefcase className="w-4 h-4 text-amber-500" />
              <span>Connected Clients ({connectedClients.length})</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('people', 'clients')} className="text-[11px] text-primary hover:underline flex items-center gap-0.5">
              Portal Access <ArrowRight className="w-3 h-3" />
            </button>
          </div>
          {connectedClients.length === 0 ? (
            <div className="py-4 text-center space-y-2">
              <p className="text-xs text-muted-foreground">No external clients connected to this project.</p>
              <Button size="sm" variant="outline" onClick={() => onQuickAction?.('add-client')} className="h-7 text-[11px]">
                + Connect Client
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {connectedClients.map((pc: any) => (
                <div
                  key={pc.id}
                  onClick={() => onNavigate?.('people', 'clients')}
                  className="flex items-center justify-between p-2 rounded-xl border border-border hover:bg-muted/30 cursor-pointer text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{pc.client?.name}</p>
                    <p className="text-[10px] text-muted-foreground truncate">{pc.projectRole.replace(/_/g, ' ')}</p>
                  </div>
                  <Badge variant={pc.status === 'ACTIVE' ? 'secondary' : 'outline'} className="text-[10px]">
                    {pc.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Trend, Deadlines, Comments, Files, Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Completion Trend */}
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-emerald-500" />
            <span>7-Day Completion Velocity</span>
          </h3>
          <div className="flex items-end justify-between gap-2 h-32 pt-3">
            {(charts?.completionTrends || []).map((t: any) => (
              <div key={t.date} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                <div className="w-full flex items-end justify-center gap-1 h-24">
                  <div
                    className="w-3 rounded-t bg-emerald-500 transition-all"
                    style={{ height: `${Math.max(4, (t.completed / maxTrend) * 100)}%` }}
                    title={`Completed: ${t.completed}`}
                  />
                  <div
                    className="w-3 rounded-t bg-primary/40 transition-all"
                    style={{ height: `${Math.max(4, (t.created / maxTrend) * 100)}%` }}
                    title={`Created: ${t.created}`}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground">{t.date}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* Upcoming Deadlines */}
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Flag className="w-4 h-4 text-purple-500" />
              <span>Upcoming Deadlines</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('milestones')} className="text-[11px] text-primary hover:underline">
              Milestones
            </button>
          </div>
          {upcomingDeadlines.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">No upcoming task or milestone deadlines.</p>
          ) : (
            <div className="divide-y divide-border max-h-48 overflow-y-auto">
              {upcomingDeadlines.map((item: any) => (
                <div
                  key={`${item.type}-${item.id}`}
                  onClick={() => (item.type === 'TASK' ? onSelectTask?.(item.id) : onNavigate?.('milestones'))}
                  className="py-2 flex items-center justify-between text-xs cursor-pointer hover:bg-muted/30 px-2 rounded-lg"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Badge variant="outline" className="text-[10px] font-mono shrink-0">
                      {item.key}
                    </Badge>
                    <span className="font-medium truncate">{item.title}</span>
                  </div>
                  <span className="font-mono text-muted-foreground shrink-0 ml-2">
                    {new Date(item.dueDate).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Bottom: Recent Comments, Recent Files, Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-primary" />
              <span>Recent Discussions</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('comments')} className="text-[11px] text-primary hover:underline">
              Open All
            </button>
          </div>
          {recentComments.length === 0 ? (
            <p className="text-xs text-muted-foreground py-3">No project discussions yet.</p>
          ) : (
            <div className="space-y-2.5">
              {recentComments.map((c: any) => (
                <div key={c.id} onClick={() => onNavigate?.('comments')} className="cursor-pointer rounded-lg p-2 hover:bg-muted/30 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{c.author?.displayName || 'Member'}</span>
                    <span className="text-[10px] text-muted-foreground">{new Date(c.createdAt).toLocaleDateString()}</span>
                  </div>
                  <p className="text-muted-foreground line-clamp-2 mt-0.5">{c.content}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Paperclip className="w-4 h-4 text-primary" />
              <span>Recent Files</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('files')} className="text-[11px] text-primary hover:underline">
              All Files
            </button>
          </div>
          {recentFiles.length === 0 ? (
            <p className="text-xs text-muted-foreground py-3">No project files uploaded yet.</p>
          ) : (
            <div className="divide-y divide-border">
              {recentFiles.map((f: any) => (
                <div key={f.id} onClick={() => onNavigate?.('files')} className="py-2 flex items-center justify-between text-xs cursor-pointer hover:bg-muted/30 px-1 rounded">
                  <span className="font-medium truncate">{f.originalFileName}</span>
                  <Badge variant="outline" className="text-[10px] shrink-0">v{f.versionNumber || 1}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>

        {hasPermission('activity.view') && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-primary" />
              <span>Recent Activity</span>
            </h3>
            <button type="button" onClick={() => onNavigate?.('activity')} className="text-[11px] text-primary hover:underline">
              History
            </button>
          </div>
          {recentActivities.length === 0 ? (
            <p className="text-xs text-muted-foreground py-3">No recent activity.</p>
          ) : (
            <div className="divide-y divide-border max-h-48 overflow-y-auto">
              {recentActivities.slice(0, 6).map((act: any) => (
                <div key={act.id} className="py-2 text-xs">
                  <span className="font-semibold">{act.actor?.displayName || 'System'}</span>{' '}
                  <span className="text-muted-foreground">{act.activityType.replace(/\./g, ' ')}</span>
                  {act.newValue && <span className="font-medium"> — {act.newValue}</span>}
                </div>
              ))}
            </div>
          )}
        </Card>
        )}
      </div>
    </div>
  );
}
