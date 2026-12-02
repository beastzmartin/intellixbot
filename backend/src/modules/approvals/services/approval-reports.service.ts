import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ApprovalQueryService, displayStatus } from './approval-query.service';
import { OPEN, audit, bad } from './approval-support';

export const REPORTS = ['summary', 'pending', 'history', 'departments', 'projects', 'approvers', 'turnaround', 'overdue', 'rework', 'escalations'] as const;
export type ReportKey = (typeof REPORTS)[number];
export interface ReportQuery {
  from?: string;
  to?: string;
  departmentId?: string;
  projectId?: string;
  employeeId?: string;
}
const hours = (a: Date | null | undefined, b: Date | null | undefined) => (a && b ? (b.getTime() - a.getTime()) / 3_600_000 : null);
const avg = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
};
const median = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return Math.round((v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2) * 100) / 100;
};

/** Figures come only from stored requests, levels and decisions, limited to what the reader may see. */
@Injectable()
export class ApprovalReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Inject(forwardRef(() => ApprovalQueryService)) private readonly query: ApprovalQueryService,
  ) {}

  async report(userId: string, workspaceId: string, key: string, q: ReportQuery) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_REPORT_VIEW, { workspaceId });
    if (!REPORTS.includes(key as ReportKey)) throw bad('UNKNOWN_REPORT', 'This report does not exist.');
    const scope = await this.query.visible(userId, workspaceId);
    const where: Prisma.ApprovalRequestWhereInput = {
      AND: [
        scope,
        q.from ? { requestedAt: { gte: new Date(q.from) } } : {},
        q.to ? { requestedAt: { lte: new Date(q.to) } } : {},
        q.departmentId ? { departmentId: q.departmentId } : {},
        q.projectId ? { projectId: q.projectId } : {},
        q.employeeId ? { OR: [{ requestedById: q.employeeId }, { performerIds: { has: q.employeeId } }] } : {},
      ],
    };
    const rows = await this.prisma.approvalRequest.findMany({
      where,
      orderBy: { requestedAt: 'desc' },
      take: 5000,
      select: {
        id: true, title: true, status: true, priority: true, checkpoint: true, requestedAt: true, resolvedAt: true, finalizedAt: true, dueAt: true, isOverdue: true, escalatedAt: true, blockedAt: true, changeKind: true, submissionVersion: true, departmentId: true, projectId: true, workCompletedAt: true, requestedById: true, rejectionReason: true, revisionNotes: true,
        requester: { select: { displayName: true } },
        workflow: { select: { name: true } },
        task: { select: { taskKey: true, title: true, createdAt: true, completedAt: true } },
        stages: { select: { id: true, name: true, levelNumber: true, nodeType: true, status: true, activatedAt: true, completedAt: true, dueAt: true, overdueAt: true, escalatedAt: true, carriedOver: true, submissionVersion: true, approvers: { select: { userId: true, status: true, assignedAt: true, respondedAt: true } } } },
        escalationLogs: { select: { action: true, kind: true, step: true, createdAt: true, targetIds: true } },
      },
    });
    const [departments, projects, people] = await Promise.all([
      this.prisma.department.findMany({ where: { workspaceId }, select: { id: true, name: true } }),
      this.prisma.project.findMany({ where: { workspaceId }, select: { id: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requestedById, ...r.stages.flatMap((s) => s.approvers.map((a) => a.userId)), ...r.escalationLogs.flatMap((e) => e.targetIds)]))] } }, select: { id: true, displayName: true } }),
    ]);
    const dep = new Map(departments.map((d) => [d.id, d.name]));
    const pro = new Map(projects.map((d) => [d.id, d.name]));
    const who = new Map(people.map((d) => [d.id, d.displayName || 'Member']));
    const levels = rows.flatMap((r) => r.stages.filter((s) => s.nodeType === 'APPROVAL' && !s.carriedOver && s.status !== 'SKIPPED').map((s) => ({ ...s, request: r })));
    const now = new Date();
    const metrics = (set: typeof rows) => {
      const open = set.filter((r) => OPEN.includes(r.status));
      const closed = set.filter((r) => ['APPROVED', 'REJECTED'].includes(r.status));
      const took = closed.map((r) => hours(r.requestedAt, r.resolvedAt));
      const timed = set.flatMap((r) => r.stages).filter((s) => s.nodeType === 'APPROVAL' && s.dueAt && !s.carriedOver && (s.completedAt || s.dueAt < now) && ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'ACTIVE'].includes(s.status));
      const inTime = timed.filter((s) => s.completedAt && s.completedAt <= s.dueAt!);
      return {
        total: set.length,
        pending: open.length,
        approved: set.filter((r) => r.status === 'APPROVED').length,
        rejected: set.filter((r) => r.status === 'REJECTED').length,
        changesRequested: set.filter((r) => r.status === 'CHANGES_REQUESTED').length,
        overdue: open.filter((r) => r.isOverdue || (r.dueAt && r.dueAt < now)).length,
        escalated: set.filter((r) => r.escalatedAt).length,
        blocked: open.filter((r) => r.blockedAt).length,
        averageHours: avg(took),
        medianHours: median(took),
        slaCompliance: timed.length ? Math.round((inTime.length / timed.length) * 1000) / 10 : null,
        averageAttempts: avg(set.map((r) => r.submissionVersion)),
        // Two different clocks: doing the work, and reviewing it
        averageWorkHours: avg(set.filter((r) => r.checkpoint === 'COMPLETION').map((r) => hours(r.task?.createdAt, r.workCompletedAt))),
        averageReviewHours: avg(took),
      };
    };
    const group = (get: (r: (typeof rows)[0]) => string | null, names: Map<string, string>) => {
      const map = new Map<string, typeof rows>();
      for (const r of rows) {
        const k = get(r);
        if (k) (map.get(k) || map.set(k, []).get(k)!).push(r);
      }
      return [...map].map(([id, set]) => ({ id, name: names.get(id) || 'Removed', ...metrics(set) })).sort((a, b) => b.total - a.total);
    };
    const line = (r: (typeof rows)[0]) => ({
      id: r.id,
      task: r.task ? `${r.task.taskKey} ${r.task.title}` : r.title,
      rule: r.workflow?.name || '',
      submittedBy: r.requester.displayName || '',
      department: r.departmentId ? dep.get(r.departmentId) || '' : '',
      project: r.projectId ? pro.get(r.projectId) || '' : '',
      priority: r.priority,
      status: displayStatus(r),
      attempts: r.submissionVersion,
      requestedAt: r.requestedAt,
      dueAt: r.dueAt,
      resolvedAt: r.resolvedAt,
      hours: hours(r.requestedAt, r.resolvedAt) === null ? null : Math.round(hours(r.requestedAt, r.resolvedAt)! * 100) / 100,
      waitingFor: OPEN.includes(r.status) ? r.stages.filter((s) => s.status === 'ACTIVE').flatMap((s) => s.approvers.filter((a) => a.status === 'PENDING').map((a) => who.get(a.userId))).join(', ') : '',
      reason: r.rejectionReason || r.revisionNotes || '',
    });
    const COL = { task: 'Task', rule: 'Rule', submittedBy: 'Submitted by', department: 'Department', project: 'Project', priority: 'Priority', status: 'Status', attempts: 'Attempts', requestedAt: 'Submitted', dueAt: 'Approval due', resolvedAt: 'Decided', hours: 'Hours', waitingFor: 'Waiting for', reason: 'Reason' };
    const G = { name: 'Name', total: 'Requests', pending: 'Pending', approved: 'Approved', rejected: 'Rejected', changesRequested: 'Changes requested', overdue: 'Overdue', averageHours: 'Average hours', medianHours: 'Median hours', slaCompliance: 'In time %', averageAttempts: 'Average attempts' };
    const pick = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, (COL as any)[k]]));
    const base = { key, summary: metrics(rows), truncated: rows.length === 5000 };
    switch (key as ReportKey) {
      case 'summary': {
        const byLevel = this.byLevel(levels);
        return { ...base, columns: { name: 'Level', count: 'Reviews', averageHours: 'Average hours', medianHours: 'Median hours', waiting: 'Waiting now', slaCompliance: 'In time %' }, rows: byLevel, bottleneck: byLevel.filter((l) => l.averageHours !== null).sort((a, b) => b.averageHours! - a.averageHours!)[0] || null, pendingPerApprover: this.byApprover(levels, who).filter((a) => a.pending).map((a) => ({ id: a.id, name: a.name, pending: a.pending })) };
      }
      case 'pending':
        return { ...base, columns: pick(['task', 'submittedBy', 'department', 'project', 'priority', 'status', 'requestedAt', 'dueAt', 'waitingFor']), rows: rows.filter((r) => OPEN.includes(r.status)).map(line) };
      case 'history':
        return { ...base, columns: pick(['task', 'rule', 'submittedBy', 'department', 'project', 'status', 'attempts', 'requestedAt', 'resolvedAt', 'hours', 'reason']), rows: rows.map(line) };
      case 'departments':
        return { ...base, columns: G, rows: group((r) => r.departmentId, dep) };
      case 'projects':
        return { ...base, columns: G, rows: group((r) => r.projectId, pro) };
      case 'approvers':
        return { ...base, columns: { name: 'Approver', pending: 'Pending', overdue: 'Overdue', decided: 'Decided', approved: 'Approved', rejected: 'Rejected', changes: 'Changes requested', averageHours: 'Average hours to decide' }, rows: this.byApprover(levels, who) };
      case 'turnaround':
        return { ...base, columns: { name: 'Level', count: 'Reviews', averageHours: 'Average hours', medianHours: 'Median hours', waiting: 'Waiting now', slaCompliance: 'In time %' }, rows: this.byLevel(levels) };
      case 'overdue':
        return { ...base, columns: pick(['task', 'submittedBy', 'department', 'priority', 'requestedAt', 'dueAt', 'waitingFor']), rows: rows.filter((r) => OPEN.includes(r.status) && (r.isOverdue || (r.dueAt && r.dueAt < now))).map(line) };
      case 'rework':
        return { ...base, columns: pick(['task', 'submittedBy', 'department', 'status', 'attempts', 'reason']), rows: rows.filter((r) => r.submissionVersion > 1 || ['REJECTED', 'CHANGES_REQUESTED'].includes(r.status)).map(line).sort((a, b) => b.attempts - a.attempts) };
      case 'escalations':
        return { ...base, columns: { task: 'Task', action: 'Escalation', at: 'At', targets: 'Sent to' }, rows: rows.flatMap((r) => r.escalationLogs.filter((e) => e.kind === 'ESCALATION').map((e) => ({ id: `${r.id}:${e.step}`, task: line(r).task, action: e.action, at: e.createdAt, targets: e.targetIds.map((t) => who.get(t)).join(', ') }))) };
    }
    return base;
  }

  private byLevel(levels: any[]) {
    const now = new Date();
    const map = new Map<string, any[]>();
    for (const s of levels) (map.get(s.name) || map.set(s.name, []).get(s.name)!).push(s);
    return [...map].map(([name, set]) => {
      const took = set.filter((s) => s.completedAt && ['APPROVED', 'REJECTED', 'CHANGES_REQUESTED'].includes(s.status)).map((s) => hours(s.activatedAt, s.completedAt));
      const timed = set.filter((s) => s.dueAt && (s.completedAt || s.dueAt < now) && s.status !== 'CANCELLED');
      return { id: name, name, count: set.length, averageHours: avg(took), medianHours: median(took), waiting: set.filter((s) => s.status === 'ACTIVE').length, slaCompliance: timed.length ? Math.round((timed.filter((s) => s.completedAt && s.completedAt <= s.dueAt).length / timed.length) * 1000) / 10 : null };
    }).sort((a, b) => b.count - a.count);
  }

  private byApprover(levels: any[], who: Map<string, string>) {
    const now = new Date();
    const map = new Map<string, any>();
    for (const s of levels)
      for (const a of s.approvers) {
        const e = map.get(a.userId) || { id: a.userId, name: who.get(a.userId) || 'Member', pending: 0, overdue: 0, decided: 0, approved: 0, rejected: 0, changes: 0, took: [] };
        map.set(a.userId, e);
        if (a.status === 'PENDING' && s.status === 'ACTIVE') {
          e.pending++;
          if (s.dueAt && s.dueAt < now) e.overdue++;
        }
        const k = { APPROVED: 'approved', REJECTED: 'rejected', CHANGES_REQUESTED: 'changes', PROOF_REQUESTED: 'changes' }[a.status as string];
        if (k) {
          e.decided++;
          e[k]++;
          e.took.push(hours(a.assignedAt, a.respondedAt));
        }
      }
    return [...map.values()].map(({ took, ...e }) => ({ ...e, averageHours: avg(took) })).sort((a, b) => b.pending - a.pending || b.decided - a.decided);
  }

  async csv(userId: string, workspaceId: string, key: string, q: ReportQuery): Promise<string> {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_REPORT_EXPORT, { workspaceId });
    const r: any = await this.report(userId, workspaceId, key, q);
    const cell = (v: unknown) => {
      let s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // Never a formula in a spreadsheet
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const keys = Object.keys(r.columns);
    await this.prisma.$transaction((tx) => audit(tx, { workspaceId, action: 'REPORT_EXPORTED', actorId: userId, notes: key, metadata: { filters: q, rows: r.rows.length } }));
    return `﻿${[keys.map((k) => cell(r.columns[k])), ...r.rows.map((x: any) => keys.map((k) => cell(x[k])))].map((l) => l.join(',')).join('\r\n')}\r\n`;
  }
}
