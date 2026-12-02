'use client';

import React from 'react';
import { WorkspaceTasksHub } from '@/components/tasks/WorkspaceTasksHub';

export default function MyTasksPage() {
  return (
    <WorkspaceTasksHub
      initialScope="MINE"
      contextKey="MY_TASKS"
      title="My tasks"
    />
  );
}
