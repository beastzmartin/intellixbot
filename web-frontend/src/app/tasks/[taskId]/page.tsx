'use client';

import React from 'react';
import { useParams, useRouter } from 'next/navigation';
import { TaskDetailDrawer } from '@/components/tasks/TaskDetailDrawer';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export default function TaskDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { activeWorkspaceId } = useWorkspace();
  const taskId = params.taskId as string;

  return (
    <div className="flex-1 overflow-y-auto bg-background">
      <div className="border-b border-border px-6 py-2.5 bg-card">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => router.back()}
          className="h-8 gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Tasks
        </Button>
      </div>

      <TaskDetailDrawer
        taskId={taskId}
        isOpen={true}
        onClose={() => router.back()}
        workspaceId={activeWorkspaceId || ''}
        isFullPage={true}
      />
    </div>
  );
}
