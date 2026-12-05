'use client';

import React from 'react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { WorkspaceNotificationSettings } from '@/components/settings/WorkspaceNotificationSettings';
import { NotificationPreferencesTab } from '@/components/account/NotificationPreferencesTab';
import { Bell, Shield } from 'lucide-react';
import Link from 'next/link';

export default function WorkspaceNotificationsSettingsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const canManage =
    hasPermission('notifications.manage') ||
    hasPermission('notifications.rules.manage') ||
    hasPermission('notifications.templates.manage') ||
    hasPermission('notifications.logs.view');

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Bell className="h-5 w-5 text-indigo-600" />
            Workspace Notification Settings
          </h1>
          <p className="text-xs text-slate-500">
            Configure event matrix, channels, recipient rules, escalations, quiet hours, templates & usage.
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href="/account?tab=notifications"
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
          >
            <Shield className="h-3.5 w-3.5" /> Personal Preferences
          </Link>
        </div>
      </div>

      {canManage && activeWorkspaceId ? (
        <WorkspaceNotificationSettings workspaceId={activeWorkspaceId} />
      ) : (
        <NotificationPreferencesTab workspaceId={activeWorkspaceId || undefined} />
      )}
    </div>
  );
}
