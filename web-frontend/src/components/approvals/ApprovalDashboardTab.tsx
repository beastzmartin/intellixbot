'use client';

import React from 'react';
import {
  FileCheck2,
  Clock,
  CheckCircle2,
  XCircle,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  TrendingUp,
  Building2,
  Calendar,
  Layers,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Avatar } from '@/components/ui/Avatar';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalDashboardSummary, ApprovalRequest } from '@/lib/api/approvals.api';

interface ApprovalDashboardTabProps {
  summary: ApprovalDashboardSummary | null;
  loading: boolean;
  onSelectTab: (tab: string) => void;
  onOpenReview: (request: ApprovalRequest) => void;
}

export function ApprovalDashboardTab({
  summary,
  loading,
  onSelectTab,
  onOpenReview,
}: ApprovalDashboardTabProps) {
  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-64 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
    );
  }

  const m = summary?.metrics;

  return (
    <div className="space-y-6">
      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        {/* Awaiting My Approval (Urgent Action) */}
        <Card
          onClick={() => onSelectTab('AWAITING_MY_APPROVAL')}
          className="cursor-pointer hover:border-amber-500/50 transition-all border-amber-500/20 bg-amber-500/5"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
              Awaiting My Sign-off
            </span>
            <AlertCircle className="w-4 h-4 text-amber-600" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-amber-700 dark:text-amber-400">
              {m?.awaitingMyApproval ?? 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Requires your review</p>
          </CardContent>
        </Card>

        {/* Pending Approvals */}
        <Card
          onClick={() => onSelectTab('PENDING')}
          className="cursor-pointer hover:border-primary/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Active In Review
            </span>
            <Clock className="w-4 h-4 text-primary" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-foreground">{m?.pendingRequests ?? 0}</div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Total pending workflow stages</p>
          </CardContent>
        </Card>

        {/* Approved Requests */}
        <Card
          onClick={() => onSelectTab('APPROVED')}
          className="cursor-pointer hover:border-emerald-500/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Approved
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
              {m?.approvedRequests ?? 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Successfully signed off</p>
          </CardContent>
        </Card>

        {/* Changes Requested */}
        <Card
          onClick={() => onSelectTab('CHANGES_REQUESTED')}
          className="cursor-pointer hover:border-amber-500/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Changes Requested
            </span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-amber-600">
              {m?.changesRequested ?? 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Returned for revision</p>
          </CardContent>
        </Card>

        {/* Rejected Requests */}
        <Card
          onClick={() => onSelectTab('REJECTED')}
          className="cursor-pointer hover:border-rose-500/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Rejected
            </span>
            <XCircle className="w-4 h-4 text-rose-500" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-rose-600">
              {m?.rejectedRequests ?? 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Declined requests</p>
          </CardContent>
        </Card>

        {/* Overdue Approvals */}
        <Card
          onClick={() => onSelectTab('OVERDUE')}
          className="cursor-pointer hover:border-rose-500/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Overdue
            </span>
            <AlertCircle className="w-4 h-4 text-destructive" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-destructive">
              {m?.overdueApprovals ?? 0}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Past deadline</p>
          </CardContent>
        </Card>

        {/* Average Turnaround Time */}
        <Card className="hover:border-primary/50 transition-all">
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Turnaround Time
            </span>
            <TrendingUp className="w-4 h-4 text-primary" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-primary">
              {m?.averageTurnaroundHours ? `${m.averageTurnaroundHours}h` : '0h'}
            </div>
            <p className="text-[10px] text-muted-foreground mt-0.5">Avg resolution time</p>
          </CardContent>
        </Card>

        {/* Total Approval Volume */}
        <Card
          onClick={() => onSelectTab('ALL')}
          className="cursor-pointer hover:border-primary/50 transition-all"
        >
          <CardHeader className="p-4 pb-1 flex flex-row items-center justify-between">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
              Total Volume
            </span>
            <FileCheck2 className="w-4 h-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="p-4 pt-1">
            <div className="text-2xl font-extrabold text-foreground">{m?.totalRequests ?? 0}</div>
            <p className="text-[10px] text-muted-foreground mt-0.5">All tracked submissions</p>
          </CardContent>
        </Card>
      </div>

      {/* Main Grid: Recently Submitted & Upcoming Deadlines */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Cols: Recently Submitted */}
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader className="p-5 border-b border-border flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-primary" />
                  <span>Recently Submitted Approvals</span>
                </CardTitle>
                <CardDescription>Live incoming sign-off requests requiring management verification.</CardDescription>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSelectTab('PENDING')}
                className="text-xs text-primary gap-1"
              >
                <span>View all</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </CardHeader>
            <CardContent className="p-0 divide-y divide-border">
              {(!summary?.recentRequests || summary.recentRequests.length === 0) ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No approval requests submitted yet.
                </div>
              ) : (
                summary.recentRequests.map((req) => (
                  <div
                    key={req.id}
                    onClick={() => onOpenReview(req)}
                    className="p-4 flex items-center justify-between hover:bg-muted/40 transition-colors gap-3 cursor-pointer"
                  >
                    <div className="flex items-center space-x-3 min-w-0">
                      <Avatar
                        name={req.requester.displayName}
                        src={req.requester.avatarUrl || undefined}
                        size="sm"
                        className="h-8 w-8 shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold truncate text-foreground">
                            {req.title || req.task?.title || 'Approval Request'}
                          </span>
                          <Badge variant="outline" className="text-[10px] uppercase font-mono">
                            {req.module}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                          <span>{req.requester.displayName}</span>
                          <span>•</span>
                          <span>Stage {req.currentStage} of {req.totalStages}</span>
                          <span>•</span>
                          <span>{new Date(req.requestedAt).toLocaleDateString()}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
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
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Col: Upcoming Deadlines & Department Pending */}
        <div className="space-y-6">
          {/* Upcoming Deadlines */}
          <Card>
            <CardHeader className="p-4 border-b border-border">
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-purple-500" />
                <span>Upcoming Deadlines</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-2.5">
              {(!summary?.upcomingDeadlines || summary.upcomingDeadlines.length === 0) ? (
                <p className="text-xs text-muted-foreground">No upcoming approval deadlines.</p>
              ) : (
                summary.upcomingDeadlines.map((req) => (
                  <div
                    key={req.id}
                    onClick={() => onOpenReview(req)}
                    className="flex items-center justify-between text-xs p-2 rounded-lg hover:bg-muted/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{req.title || req.task?.title}</p>
                      <p className="text-[10px] text-muted-foreground">Req by {req.requester.displayName}</p>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground shrink-0 ml-2">
                      {req.dueAt ? new Date(req.dueAt).toLocaleDateString() : 'No date'}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Department Pending Approvals */}
          <Card>
            <CardHeader className="p-4 border-b border-border">
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-primary" />
                <span>Department Queues</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-2.5">
              {(!summary?.departmentWisePending || summary.departmentWisePending.length === 0) ? (
                <p className="text-xs text-muted-foreground">No departmental approvals pending.</p>
              ) : (
                summary.departmentWisePending.map((dept) => (
                  <div
                    key={dept.id}
                    onClick={() => onSelectTab('PENDING')}
                    className="flex items-center justify-between text-xs p-2 rounded-lg hover:bg-muted/40 cursor-pointer"
                  >
                    <span className="font-semibold flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: dept.color || '#4f46e5' }} />
                      <span>{dept.name}</span>
                    </span>
                    <Badge variant="outline" className="text-[10px]">
                      {dept.pendingCount} pending
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
