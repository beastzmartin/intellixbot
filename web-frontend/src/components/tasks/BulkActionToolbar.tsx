'use client';

import React from 'react';
import { Button } from '@/components/ui/Button';
import {
  Archive,
  Calendar,
  CheckCircle2,
  Copy,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { TaskStatus } from '@/lib/api/tasks.api';

interface BulkActionToolbarProps {
  selectedCount: number;
  onClearSelection: () => void;
  statuses: TaskStatus[];
  members?: Array<{ userId: string; user?: { displayName?: string } }>;
  departments?: Array<{ id: string; name: string }>;
  labels?: Array<{ id: string; name: string }>;
  isPersonalWorkspace?: boolean;
  onBulkStatusChange: (statusId: string) => void;
  onBulkPriorityChange: (priority: string) => void;
  onBulkDueDateChange: (date: string | null) => void;
  onBulkAssigneeAdd?: (userId: string) => void;
  onBulkDepartmentChange?: (departmentId: string | null) => void;
  onBulkLabelAdd?: (labelId: string) => void;
  onBulkComplete?: () => void;
  onBulkReopen?: () => void;
  onBulkDuplicate?: () => void;
  onBulkArchive: () => void;
  onBulkDelete: () => void;
  isOperating: boolean;
}

export function BulkActionToolbar({
  selectedCount,
  onClearSelection,
  statuses,
  members = [],
  departments = [],
  labels = [],
  isPersonalWorkspace = false,
  onBulkStatusChange,
  onBulkPriorityChange,
  onBulkDueDateChange,
  onBulkAssigneeAdd,
  onBulkDepartmentChange,
  onBulkLabelAdd,
  onBulkComplete,
  onBulkReopen,
  onBulkDuplicate,
  onBulkArchive,
  onBulkDelete,
  isOperating,
}: BulkActionToolbarProps) {
  if (selectedCount === 0) return null;

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[95vw] flex items-center gap-2 rounded-2xl border border-border bg-card/95 px-4 py-2.5 shadow-2xl backdrop-blur-md">
      <div className="flex items-center gap-2 pr-3 border-r border-border shrink-0">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
          {selectedCount}
        </span>
        <span className="text-xs font-medium text-foreground">selected</span>
        <button
          type="button"
          onClick={onClearSelection}
          className="text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors"
          title="Clear selection"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        {onBulkComplete && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1"
            disabled={isOperating}
            onClick={onBulkComplete}
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Complete
          </Button>
        )}

        {onBulkReopen && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1"
            disabled={isOperating}
            onClick={onBulkReopen}
          >
            <RotateCcw className="h-3.5 w-3.5 text-amber-500" /> Reopen
          </Button>
        )}

        <select
          disabled={isOperating}
          onChange={(e) => {
            if (e.target.value) {
              onBulkStatusChange(e.target.value);
              e.target.value = '';
            }
          }}
          className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer"
          defaultValue=""
        >
          <option value="" disabled>
            Status...
          </option>
          {statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          disabled={isOperating}
          onChange={(e) => {
            if (e.target.value) {
              onBulkPriorityChange(e.target.value);
              e.target.value = '';
            }
          }}
          className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer"
          defaultValue=""
        >
          <option value="" disabled>
            Priority...
          </option>
          <option value="URGENT">Urgent</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
          <option value="NONE">None</option>
        </select>

        {onBulkAssigneeAdd && members.length > 0 && (
          <select
            disabled={isOperating}
            onChange={(e) => {
              if (e.target.value) {
                onBulkAssigneeAdd(e.target.value);
                e.target.value = '';
              }
            }}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer max-w-[130px]"
            defaultValue=""
          >
            <option value="" disabled>
              + Assignee...
            </option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.user?.displayName || m.userId}
              </option>
            ))}
          </select>
        )}

        {!isPersonalWorkspace && onBulkDepartmentChange && departments.length > 0 && (
          <select
            disabled={isOperating}
            onChange={(e) => {
              if (e.target.value) {
                onBulkDepartmentChange(e.target.value === '__NONE__' ? null : e.target.value);
                e.target.value = '';
              }
            }}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer max-w-[130px]"
            defaultValue=""
          >
            <option value="" disabled>
              Department...
            </option>
            <option value="__NONE__">Unassign Dept</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}

        {onBulkLabelAdd && labels.length > 0 && (
          <select
            disabled={isOperating}
            onChange={(e) => {
              if (e.target.value) {
                onBulkLabelAdd(e.target.value);
                e.target.value = '';
              }
            }}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs font-medium text-foreground cursor-pointer max-w-[120px]"
            defaultValue=""
          >
            <option value="" disabled>
              + Label...
            </option>
            {labels.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1"
          disabled={isOperating}
          onClick={() => onBulkDueDateChange(new Date().toISOString())}
        >
          <Calendar className="h-3.5 w-3.5" />
          Due Today
        </Button>

        {onBulkDuplicate && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs gap-1"
            disabled={isOperating}
            onClick={onBulkDuplicate}
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 text-xs gap-1"
          disabled={isOperating}
          onClick={onBulkArchive}
        >
          <Archive className="h-3.5 w-3.5" />
          Archive
        </Button>

        <Button
          type="button"
          variant="destructive"
          size="sm"
          className="h-8 text-xs gap-1"
          disabled={isOperating}
          onClick={onBulkDelete}
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </Button>
      </div>
    </div>
  );
}
