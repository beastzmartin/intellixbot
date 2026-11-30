'use client';

import React, { useState, useEffect } from 'react';
import { Users, AlertCircle, Building2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { projectsApi, ProjectDepartmentLink } from '@/lib/api/projects.api';
import { tasksApi } from '@/lib/api/tasks.api';

export function ProjectWorkloadTab({
  projectId,
  departments,
  canAssignTasks,
  onSelectTask,
  onRefresh,
}: {
  projectId: string;
  departments: ProjectDepartmentLink[];
  canAssignTasks: boolean;
  onSelectTask: (taskId: string) => void;
  onRefresh: () => void;
}) {
  const [workload, setWorkload] = useState<any>(null);
  const [deptFilter, setDeptFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const loadWorkload = async () => {
    try {
      setLoading(true);
      const data = await projectsApi.getWorkload(projectId, deptFilter || undefined).catch(() => null);
      setWorkload(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkload();
  }, [projectId, deptFilter]);

  const handleAssignTask = async (taskId: string, userId: string) => {
    if (!userId) return;
    await tasksApi.assignUsers(taskId, [userId]);
    await loadWorkload();
    onRefresh();
  };

  if (loading) {
    return <div className="p-8 text-center text-xs text-muted-foreground">Calculating resource workload...</div>;
  }

  if (!workload) {
    return <div className="p-8 text-center text-xs text-muted-foreground">Workload data unavailable.</div>;
  }

  const { employees, unassignedTasks, departmentWorkload } = workload;

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">Resource & Capacity Management</h3>
          <p className="text-xs text-muted-foreground">
            Monitor task allocation, cross-project utilization, estimated vs actual hours, and unassigned work.
          </p>
        </div>

        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="h-9 rounded-xl border border-border bg-card px-3 text-xs"
        >
          <option value="">All Project Departments</option>
          {departments.map((d) => (
            <option key={d.departmentId} value={d.departmentId}>
              {d.department.name}
            </option>
          ))}
        </select>
      </div>

      {/* Department Workload Summary */}
      {departmentWorkload.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {departmentWorkload.map((dw: any) => (
            <Card key={dw.departmentId} className="p-4 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-primary" />
                  {dw.name}
                </span>
                <Badge variant="outline" className="text-[10px]">{dw.totalTasks} tasks</Badge>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {dw.pendingTasks} pending · {dw.completedTasks} completed
              </p>
            </Card>
          ))}
        </div>
      )}

      {/* Employee Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {employees.map((emp: any) => {
          const statusColor =
            emp.status === 'OVERLOADED'
              ? 'text-destructive border-destructive/30 bg-destructive/10'
              : emp.status === 'UNDERUTILIZED'
              ? 'text-amber-600 border-amber-500/30 bg-amber-500/10'
              : 'text-emerald-600 border-emerald-500/30 bg-emerald-500/10';

          return (
            <Card key={emp.userId} className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Avatar name={emp.displayName} src={emp.avatarUrl || undefined} size="md" />
                  <div>
                    <h4 className="text-sm font-bold text-foreground">{emp.displayName}</h4>
                    <p className="text-[11px] text-muted-foreground">
                      {emp.role} · {emp.crossProjectActiveTasks} active across workspace
                    </p>
                  </div>
                </div>
                <Badge variant="outline" className={`text-[10px] ${statusColor}`}>
                  {emp.status} ({emp.utilizationPercent}%)
                </Badge>
              </div>

              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span className="text-muted-foreground">
                    Capacity: {emp.crossProjectEstimatedHours}h / {emp.capacityHours}h
                  </span>
                  <span className="font-mono">
                    Proj Est: {emp.estimatedHours}h · Logged: {emp.actualHours}h
                  </span>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      emp.status === 'OVERLOADED'
                        ? 'bg-destructive'
                        : emp.status === 'UNDERUTILIZED'
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, emp.utilizationPercent)}%` }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-[11px] bg-muted/30 rounded-xl p-2">
                <div>
                  <span className="font-bold text-foreground block">{emp.pendingTasks}</span>
                  <span className="text-muted-foreground">Pending</span>
                </div>
                <div>
                  <span className="font-bold text-emerald-500 block">{emp.completedTasks}</span>
                  <span className="text-muted-foreground">Completed</span>
                </div>
                <div>
                  <span className="font-bold text-destructive block">{emp.overdueTasks}</span>
                  <span className="text-muted-foreground">Overdue</span>
                </div>
              </div>

              {emp.tasks.length > 0 && (
                <div className="space-y-1 max-h-32 overflow-y-auto pt-1">
                  {emp.tasks.map((t: any) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between text-xs py-1 px-2 rounded hover:bg-muted/40"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectTask(t.id)}
                        className="truncate text-left hover:text-primary"
                      >
                        <span className="font-mono text-[10px] text-muted-foreground mr-1">{t.taskKey}</span>
                        {t.title}
                      </button>
                      {canAssignTasks && (
                        <select
                          defaultValue=""
                          onChange={(e) => handleAssignTask(t.id, e.target.value)}
                          className="h-6 rounded border border-border bg-input px-1 text-[10px] ml-2"
                        >
                          <option value="">Reassign...</option>
                          {employees
                            .filter((other: any) => other.userId !== emp.userId)
                            .map((other: any) => (
                              <option key={other.userId} value={other.userId}>
                                + {other.displayName}
                              </option>
                            ))}
                        </select>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Unassigned Tasks */}
      <Card className="p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold text-foreground flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-amber-500" />
            <span>Unassigned Tasks ({unassignedTasks.length})</span>
          </h4>
        </div>
        {unassignedTasks.length === 0 ? (
          <p className="text-xs text-muted-foreground">All active tasks have an assignee.</p>
        ) : (
          <div className="divide-y divide-border">
            {unassignedTasks.map((t: any) => (
              <div key={t.id} className="py-2 flex items-center justify-between text-xs gap-3">
                <button
                  type="button"
                  onClick={() => onSelectTask(t.id)}
                  className="truncate text-left hover:text-primary font-medium"
                >
                  <span className="font-mono text-muted-foreground mr-1.5">{t.taskKey}</span>
                  {t.title}
                </button>
                {canAssignTasks && (
                  <select
                    defaultValue=""
                    onChange={(e) => handleAssignTask(t.id, e.target.value)}
                    className="h-7 rounded-lg border border-border bg-input px-2 text-xs shrink-0"
                  >
                    <option value="">Assign employee...</option>
                    {employees.map((emp: any) => (
                      <option key={emp.userId} value={emp.userId}>
                        {emp.displayName} ({emp.utilizationPercent}% used)
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
