import type {
  Department,
  DepartmentMember,
  DepartmentMetrics,
  DepartmentReports,
  DepartmentRole,
} from '@/types/department';

/**
 * The departments API returns `taskStats` / `totalMembers` (list + detail),
 * `summary` + `memberWorkload[].user` (reports) and `activeTasks` (members).
 * The web types use `metrics` / `memberCount` / flat report fields. These
 * adapters map the server shape onto the web types in one place so the pages
 * show the server's numbers instead of falling back to zeros.
 */

type Raw = Record<string, any>;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function toMetrics(raw: Raw): DepartmentMetrics {
  const s: Raw = raw.metrics || raw.taskStats || {};
  const totalTasks = num(s.totalTasks);
  const completedTasks = num(s.completedTasks);
  return {
    totalTasks,
    completedTasks,
    pendingTasks: s.pendingTasks != null ? num(s.pendingTasks) : Math.max(0, totalTasks - completedTasks),
    overdueTasks: num(s.overdueTasks),
    completionRate:
      s.completionRate != null
        ? num(s.completionRate)
        : s.progressPercentage != null
          ? num(s.progressPercentage)
          : totalTasks > 0
            ? Math.round((completedTasks / totalTasks) * 100)
            : 0,
  };
}

export function normalizeDepartment(raw: Raw): Department {
  return {
    ...(raw as Department),
    memberCount: num(raw.memberCount ?? raw.totalMembers ?? raw._count?.members),
    metrics: toMetrics(raw),
  };
}

export function normalizeDepartmentMember(raw: Raw): DepartmentMember {
  return {
    ...(raw as DepartmentMember),
    activeWorkload: num(raw.activeWorkload ?? raw.activeTasks),
  };
}

export function normalizeDepartmentReports(raw: Raw | null | undefined): DepartmentReports | null {
  if (!raw) return null;
  const summary = toMetrics({ metrics: raw.summary || raw });
  const p: Raw = raw.priorityBreakdown || {};
  const workload: Raw[] = Array.isArray(raw.memberWorkload) ? raw.memberWorkload : [];
  return {
    ...summary,
    priorityBreakdown: {
      urgent: num(p.urgent),
      high: num(p.high),
      medium: num(p.medium),
      low: num(p.low),
    },
    memberWorkload: workload.map((m) => ({
      userId: m.userId ?? m.user?.id ?? '',
      displayName: m.displayName ?? m.user?.displayName ?? 'Unknown',
      avatarUrl: m.avatarUrl ?? m.user?.avatarUrl ?? null,
      role: (m.role ?? m.departmentRole ?? 'MEMBER') as DepartmentRole,
      activeTasks: num(m.activeTasks ?? m.active),
      completedTasks: num(m.completedTasks ?? m.completed),
      overdueTasks: num(m.overdueTasks ?? m.overdue),
    })),
  };
}
