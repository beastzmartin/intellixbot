'use client';

import React from 'react';
import { CheckSquare, FolderKanban } from 'lucide-react';
import { AssetImage } from '@/components/ui/AssetImage';
import { Avatar } from '@/components/ui/Avatar';
import { ActiveOnboarding } from '@/lib/api/onboarding.api';

/** What the person is building, drawn from what they have entered so far. Decorative on wide screens only. */
export function WorkspacePreview({ state }: { state: ActiveOnboarding }) {
  const d = state.draft;
  const name = d.BUSINESS?.businessName || state.workspace?.businessName || d.WORKSPACE?.name || state.workspace?.name || '';
  const departments: string[] = (d.TEAM?.departments || []).slice(0, 4);
  const people: string[] = (d.TEAM?.rows || []).map((r: { contact: string }) => r.contact).slice(0, 3);
  const first = state.firstAction || (d.FIRST_ACTION?.title ? { type: d.FIRST_ACTION.type, title: d.FIRST_ACTION.title } : null);
  const industry = d.BUSINESS?.industry || state.workspace?.industry;
  const Line = ({ w }: { w: string }) => <span className="block h-2 rounded bg-surface-active" style={{ width: w }} />;

  return (
    <div aria-hidden className="w-full max-w-lg select-none overflow-hidden rounded-xl border border-border bg-surface shadow-popover">
      <div className="flex min-h-[400px]">
        <div className="w-44 shrink-0 border-r border-sidebar-border bg-sidebar p-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-primary text-xs font-semibold text-primary-foreground">
              <AssetImage
                src={state.workspace?.logoUrl}
                alt=""
                className="h-full w-full object-cover"
                fallback={(name || 'W').charAt(0).toUpperCase()}
              />
            </span>
            <span className="truncate text-xs font-medium">{name || 'Your workspace'}</span>
          </div>
          <div className="mt-5 space-y-3">
            <Line w="70%" />
            <Line w="55%" />
            <Line w="62%" />
          </div>
          {departments.length > 0 && (
            <ul className="mt-6 space-y-2">
              {departments.map((x) => (
                <li key={x} className="truncate text-[11px] text-muted-foreground">
                  {x}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="min-w-0 flex-1 p-5">
          <p className="truncate text-sm font-medium">
            {state.profile.displayName ? `${state.profile.displayName.split(' ')[0]}’s dashboard` : 'Dashboard'}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{industry || 'Your work, in one place'}</p>
          <div className="mt-5 rounded-lg border border-border p-3">
            {first ? (
              <div className="flex items-center gap-2.5">
                {first.type === 'PROJECT' ? (
                  <FolderKanban className="h-4 w-4 shrink-0 text-primary-ink" strokeWidth={1.5} />
                ) : (
                  <CheckSquare className="h-4 w-4 shrink-0 text-primary-ink" strokeWidth={1.5} />
                )}
                <span className="truncate text-xs">{first.title}</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                <Line w="80%" />
                <Line w="50%" />
              </div>
            )}
          </div>
          <div className="mt-3 space-y-2.5 rounded-lg border border-border p-3">
            <Line w="66%" />
            <Line w="74%" />
            <Line w="40%" />
          </div>
          <div className="mt-5 flex items-center">
            <Avatar size="sm" src={state.profile.avatarUrl} name={state.profile.displayName || 'You'} />
            {people.map((p) => (
              <Avatar key={p} size="sm" name={p} className="-ml-1.5" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
