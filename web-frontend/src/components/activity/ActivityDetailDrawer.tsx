'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  X,
  ExternalLink,
  Clock,
  User,
  Building2,
  FolderKanban,
  CheckSquare,
  Briefcase,
  ArrowRight,
  ShieldCheck,
  Bot,
  Laptop,
  Smartphone,
  Terminal,
  Cpu,
  History,
  CheckCircle2,
  Paperclip,
  FileText,
  Camera,
  AlertCircle,
  Copy,
  Check,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  ActivityFeedItem,
  ActivityDetailResponse,
  activityApi,
} from '@/lib/api/activity.api';
import { cn } from '@/lib/utils';

interface ActivityDetailDrawerProps {
  activity: ActivityFeedItem | null;
  workspaceId: string;
  onClose: () => void;
  onSelectRelated?: (item: ActivityFeedItem) => void;
  onOpenTask?: (taskId: string) => void;
}

export function ActivityDetailDrawer({
  activity,
  workspaceId,
  onClose,
  onSelectRelated,
  onOpenTask,
}: ActivityDetailDrawerProps) {
  const [details, setDetails] = useState<ActivityDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!activity) {
      setDetails(null);
      return;
    }

    let isMounted = true;
    setLoading(true);

    activityApi
      .getActivityDetails(workspaceId, activity.id)
      .then((res) => {
        if (isMounted) setDetails(res);
      })
      .catch((err) => {
        console.warn('Failed to load detailed activity history:', err);
        // Fallback to basic activity payload
        if (isMounted) {
          setDetails({
            activity,
            relatedActivities: [],
            automationRun: null,
          });
        }
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activity, workspaceId]);

  if (!activity) return null;

  const current = details?.activity || activity;

  const handleCopyId = () => {
    navigator.clipboard.writeText(current.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const exactDate = new Date(current.createdAt).toLocaleString(undefined, {
    dateStyle: 'full',
    timeStyle: 'medium',
  });

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/40 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div
        className="w-full max-w-lg bg-surface border-l border-border h-full shadow-2xl flex flex-col select-none animate-in slide-in-from-right duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-16 px-6 border-b border-border flex items-center justify-between shrink-0 bg-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs shrink-0">
              ACT
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-foreground truncate">Activity Details</h2>
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="font-mono truncate">{current.id}</span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="hover:text-foreground transition-colors"
                  title="Copy ID"
                >
                  {copiedId ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Action Overview Box */}
          <div className="p-4 rounded-xl border border-border/80 bg-muted/20 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Badge variant="default" className="text-[10px] font-mono tracking-wider">
                {current.category}
              </Badge>
              <span className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                {exactDate}
              </span>
            </div>

            <h3 className="text-sm font-bold text-foreground leading-snug">
              {current.title}
            </h3>

            <p className="text-xs text-muted-foreground leading-relaxed whitespace-pre-wrap">
              {current.description}
            </p>
          </div>

          {/* Actor Profile Section */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Responsible Actor
            </h4>
            <div className="flex items-center gap-3 p-3 rounded-xl border border-border bg-surface">
              <Avatar
                src={current.actor.avatarUrl}
                name={current.actor.displayName}
                size="md"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-foreground truncate">
                  {current.actor.displayName}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {current.actor.email || current.actor.phoneNumber || 'Workspace Member'}
                </p>
              </div>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-muted text-muted-foreground">
                {current.activitySource}
              </span>
            </div>
          </div>

          {/* Diffs / Value Comparison Section */}
          {(current.fieldChanged || current.previousValue || current.newValue) && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Value Changes
              </h4>
              <div className="p-3.5 rounded-xl border border-border bg-surface space-y-3">
                <div className="text-[11px] font-mono text-muted-foreground">
                  Field Changed:{' '}
                  <span className="font-semibold text-foreground">
                    {current.fieldChanged || 'General State'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  {/* Previous Value */}
                  <div className="p-2.5 rounded-lg border border-rose-500/20 bg-rose-500/5 space-y-1">
                    <span className="text-[10px] font-bold text-rose-600 uppercase tracking-wider">
                      Previous Value
                    </span>
                    <p className="text-xs font-medium text-foreground break-all">
                      {current.previousValue ? current.previousValue : '(empty)'}
                    </p>
                  </div>

                  {/* New Value */}
                  <div className="p-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 space-y-1">
                    <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider">
                      Updated Value
                    </span>
                    <p className="text-xs font-medium text-foreground break-all">
                      {current.newValue ? current.newValue : '(empty)'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Associated Entity Deep Links */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Associated Context & Records
            </h4>
            <div className="space-y-2">
              {current.taskId && (
                <div className="flex items-center justify-between p-3 rounded-xl border border-border bg-surface hover:border-primary/50 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckSquare className="w-4 h-4 text-primary shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">
                        {current.taskTitle || 'Associated Task'}
                      </p>
                      {current.taskKey && (
                        <p className="text-[10px] font-mono text-muted-foreground">
                          {current.taskKey}
                        </p>
                      )}
                    </div>
                  </div>
                  {onOpenTask ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-xs h-7"
                      onClick={() => onOpenTask(current.taskId!)}
                    >
                      Open Task
                    </Button>
                  ) : null}
                </div>
              )}

              {current.projectId && current.projectName && (
                <div className="flex items-center justify-between p-3 rounded-xl border border-border bg-surface hover:border-primary/50 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderKanban className="w-4 h-4 text-cyan-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">
                        {current.projectName}
                      </p>
                      <p className="text-[10px] text-muted-foreground">Project Workspace</p>
                    </div>
                  </div>
                  <Link href={`/projects/${current.projectId}`}>
                    <Button size="sm" variant="outline" className="text-xs h-7 gap-1">
                      <span>View</span>
                      <ExternalLink className="w-3 h-3" />
                    </Button>
                  </Link>
                </div>
              )}

              {current.departmentName && (
                <div className="flex items-center gap-2.5 p-3 rounded-xl border border-border bg-surface">
                  <Building2 className="w-4 h-4 text-indigo-600 shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-foreground truncate">
                      {current.departmentName}
                    </p>
                    <p className="text-[10px] text-muted-foreground">Department Unit</p>
                  </div>
                </div>
              )}

              {current.clientName && (
                <div className="flex items-center gap-2.5 p-3 rounded-xl border border-border bg-surface">
                  <Briefcase className="w-4 h-4 text-blue-600 shrink-0" />
                  <div>
                    <p className="text-xs font-bold text-foreground truncate">
                      {current.clientName}
                    </p>
                    <p className="text-[10px] text-muted-foreground">External Client Account</p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Checklist Proof Preview if available */}
          {current.proof && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Submitted Verification Proof
              </h4>
              <div className="p-3.5 rounded-xl border border-teal-500/20 bg-teal-500/5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-teal-700 flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5" />
                    {current.proof.type || 'IMAGE'} Verification
                  </span>
                  <Badge variant="success" className="text-[10px]">
                    {current.proof.status || 'SUBMITTED'}
                  </Badge>
                </div>

                {current.proof.url && (
                  <div className="rounded-lg overflow-hidden border border-border bg-black/5 max-h-48">
                    <img
                      src={current.proof.url}
                      alt="Proof"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                {current.proof.notes && (
                  <p className="text-xs text-muted-foreground italic">
                    "{current.proof.notes}"
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Attachments Section if available */}
          {current.attachments && current.attachments.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                File Attachments ({current.attachments.length})
              </h4>
              <div className="space-y-2">
                {current.attachments.map((file, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-border bg-surface text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                      <span className="font-medium text-foreground truncate">{file.name}</span>
                    </div>
                    {file.size && (
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {(file.size / 1024).toFixed(0)} KB
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Automation Run Details */}
          {details?.automationRun && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Automation Execution Details
              </h4>
              <div className="p-3.5 rounded-xl border border-purple-500/20 bg-purple-500/5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-purple-700 flex items-center gap-1.5">
                    <Bot className="w-4 h-4" />
                    {details.automationRun.automationName}
                  </span>
                  <Badge variant="default" className="text-[10px] bg-purple-500/20 text-purple-700">
                    {details.automationRun.status}
                  </Badge>
                </div>
                <div className="text-[11px] text-muted-foreground font-mono">
                  Trigger: {details.automationRun.trigger}
                </div>
                {details.automationRun.details && (
                  <p className="text-xs text-muted-foreground">
                    {details.automationRun.details}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Related Activity Timeline */}
          {details?.relatedActivities && details.relatedActivities.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                Related Activity History
              </h4>
              <div className="space-y-2">
                {details.relatedActivities.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => onSelectRelated && onSelectRelated(item)}
                    className="p-2.5 rounded-lg border border-border/80 bg-surface hover:border-primary/50 cursor-pointer transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-foreground truncate">
                        {item.actor.displayName}
                      </span>
                      <span className="text-muted-foreground shrink-0 text-[10px]">
                        {new Date(item.createdAt).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground line-clamp-1">
                      {item.title}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-border shrink-0 bg-surface flex justify-end">
          <Button variant="outline" size="md" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}
