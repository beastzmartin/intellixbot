'use client';

import React from 'react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { WorkspaceNotificationSettings } from '@/components/settings/WorkspaceNotificationSettings';
import { NotificationPreferencesTab } from '@/components/account/NotificationPreferencesTab';
import { Bell, BellRing, Shield } from 'lucide-react';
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
          <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <Bell className="h-5 w-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
            Notification settings
          </h1>
          <p className="text-xs text-muted-foreground">
            {canManage
              ? 'Events, channels, recipients, escalations, quiet hours, templates and usage for this workspace.'
              : 'Choose how you hear about activity in this workspace.'}
          </p>
        </div>
        <div className="flex gap-2">
          {canManage && (
            <Link
              href="/alerts-wallet"
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
            >
              <BellRing className="h-3.5 w-3.5" aria-hidden /> Notification Command Center
            </Link>
          )}
          <Link
            href="/account?tab=notifications"
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Shield className="h-3.5 w-3.5" aria-hidden /> Personal preferences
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
