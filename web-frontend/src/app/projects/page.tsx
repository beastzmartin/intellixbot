'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { Archive, LayoutTemplate, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { CardGridSkeleton, ListSkeleton, BoardSkeleton } from '@/components/workspace-ui/Skeletons';
import { PageHeader } from '@/components/workspace-ui/PageHeader';
import { StatStrip } from '@/components/workspace-ui/StatStrip';
import { useShortcuts } from '@/components/workspace-ui/useShortcuts';
import { cn } from '@/lib/utils';
import { useProjectsHub } from '@/components/projects/hub/useProjectsHub';
import { ProjectsToolbar } from '@/components/projects/hub/ProjectsToolbar';
import { ProjectsGridView } from '@/components/projects/hub/ProjectsGridView';
import { ProjectsListView } from '@/components/projects/hub/ProjectsListView';
import { ProjectsArchivedView } from '@/components/projects/hub/ProjectsArchivedView';

// Views other than the default grid, and the modals, load when first used
const ProjectsTableView = dynamic(() => import('@/components/projects/hub/ProjectsTableView').then((m) => m.ProjectsTableView), { ssr: false, loading: () => <ListSkeleton rows={8} leading="emblem" /> });
const ProjectsKanbanView = dynamic(() => import('@/components/projects/hub/ProjectsKanbanView').then((m) => m.ProjectsKanbanView), { ssr: false, loading: () => <BoardSkeleton columns={5} /> });
const ProjectsTimelineView = dynamic(() => import('@/components/projects/hub/ProjectsTimelineView').then((m) => m.ProjectsTimelineView), { ssr: false, loading: () => <ListSkeleton rows={8} leading="none" /> });
const ProjectTemplatesPicker = dynamic(() => import('@/components/projects/hub/ProjectTemplatesPicker').then((m) => m.ProjectTemplatesPicker), { ssr: false });
const ProjectsPageModals = dynamic(() => import('@/components/projects/hub/ProjectsPageModals').then((m) => m.ProjectsPageModals), { ssr: false });

/**
 * Projects portfolio. State, loading and actions live in `useProjectsHub`; each part of the page is its own
 * component in components/projects/hub (premium UI phase 4, DEC-357).
 */
export default function ProjectsPage() {
  const h = useProjectsHub();
  const {
    workspace,
    summary,
    isLoading,
    isRefreshing,
    fetchAll,
    viewMode,
    setViewMode,
    canCreateProject,
    openTemplatesPicker,
    setEditingProject,
    setInitialTemplateId,
    setFormOpen,
    metricCards,
    filteredProjects,
    activeFilterChips,
    resetAllFilters,
    templatesModalOpen,
    notice,
  } = h;

  const newProject = () => {
    setEditingProject(null);
    setInitialTemplateId(undefined);
    setFormOpen(true);
  };
  // P new project · / search
  useShortcuts({ p: canCreateProject ? newProject : undefined });

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
      <PageHeader
        title="Projects"
        context={
          <>
            {workspace?.name ? `${workspace.name} · ` : ''}
            <span className="tabular-nums">
              {summary.totalProjects} {summary.totalProjects === 1 ? 'project' : 'projects'}
            </span>
          </>
        }
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => fetchAll(true)} disabled={isRefreshing} title="Refresh projects" aria-label="Refresh projects">
              <RefreshCw className={cn('h-3.5 w-3.5', isRefreshing && 'animate-spin')} strokeWidth={1.5} />
            </Button>
            <Button type="button" variant={viewMode === 'archived' ? 'secondary' : 'outline'} size="sm" onClick={() => setViewMode(viewMode === 'archived' ? 'grid' : 'archived')}>
              <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
              Archived
            </Button>
            {canCreateProject && (
              <Button type="button" variant="outline" size="sm" onClick={openTemplatesPicker}>
                <LayoutTemplate className="h-3.5 w-3.5" strokeWidth={1.5} />
                Templates
              </Button>
            )}
            {canCreateProject && (
              <Button type="button" onClick={newProject} className="gap-1.5" title="New project (P)">
                <Plus className="h-4 w-4" strokeWidth={1.75} />
                New project
              </Button>
            )}
          </>
        }
      />

      {/* Headline figures double as filters */}
      <StatStrip
        label="Project overview"
        loading={isLoading && summary.totalProjects === 0}
        selected={metricCards.find((m) => m.active)?.id ?? null}
        onSelect={(id) => {
          const target = metricCards.find((m) => m.id === (id ?? metricCards.find((x) => x.active)?.id));
          // Clicking the selected figure again clears it: every card's own handler toggles
          (target ?? metricCards[0]).onClick();
        }}
        items={metricCards.map((m) => ({
          key: m.id,
          label: m.label.replace(/ Projects$/, ''),
          value: m.value,
          tone:
            m.id === 'overdue' && m.value > 0
              ? 'danger'
              : m.id === 'onhold' && m.value > 0
                ? 'warning'
                : undefined,
        }))}
      />

      <ProjectsToolbar h={h} />

      {isLoading ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading projects</span>
          <CardGridSkeleton cards={6} className="md:grid-cols-2" />
        </div>
      ) : filteredProjects.length === 0 ? (
        <EmptyStatePanel
          variant="projects"
          title={viewMode === 'archived' ? 'No archived projects' : 'No matching projects'}
          description={
            viewMode === 'archived'
              ? 'Projects archived by admins appear here and can be restored anytime.'
              : 'Adjust your search or filters, or start a fresh workspace project.'
          }
          action={
            viewMode !== 'archived' && canCreateProject ? (
              <div className="flex items-center gap-2">
                {activeFilterChips.length > 0 && (
                  <Button type="button" variant="outline" size="sm" onClick={resetAllFilters}>
                    Clear filters
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setEditingProject(null);
                    setInitialTemplateId(undefined);
                    setFormOpen(true);
                  }}
                >
                  <Plus className="w-4 h-4" />
                  <span>New project</span>
                </Button>
              </div>
            ) : viewMode === 'archived' ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setViewMode('grid')}>
                Return to active projects
              </Button>
            ) : undefined
          }
        />      ) : viewMode === 'grid' ? (
        <ProjectsGridView h={h} />
      ) : viewMode === 'archived' ? (
        <ProjectsArchivedView h={h} />
      ) : viewMode === 'list' ? (
        <ProjectsListView h={h} />
      ) : viewMode === 'table' ? (
        <ProjectsTableView h={h} />
      ) : viewMode === 'kanban' ? (
        <ProjectsKanbanView h={h} />
      ) : (
        <ProjectsTimelineView h={h} />
      )}

      {templatesModalOpen && <ProjectTemplatesPicker h={h} />}
      <ProjectsPageModals h={h} />

      {notice && (
        <div
          role="status"
          className={cn(
            'fixed bottom-4 left-1/2 z-[90] -translate-x-1/2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg',
            notice.tone === 'error'
              ? 'border-destructive/30 bg-surface text-destructive'
              : 'border-border bg-surface text-foreground',
          )}
        >
          {notice.message}
        </div>
      )}
    </div>
  );
}
