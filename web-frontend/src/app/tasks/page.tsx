'use client';

import React from 'react';
import { WorkspaceTasksHub } from '@/components/tasks/WorkspaceTasksHub';

export default function TasksPage() {
  return (
    <WorkspaceTasksHub
      initialScope="ALL"
      contextKey="TASKS_HUB"
      title="Tasks"
      subtitle="Unified workspace tasks hub across projects, departments, checklists, and approvals."
    />
  );
}
