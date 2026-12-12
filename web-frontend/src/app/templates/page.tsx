'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  CheckSquare,
  FolderKanban,
  LayoutTemplate,
  Plus,
  Trash2,
} from 'lucide-react';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Input } from '@/components/ui/Input';
import { Skeleton } from '@/components/ui/Skeleton';
import { ProjectTemplate, projectsApi } from '@/lib/api/projects.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { humanize, priorityLabel } from '@/lib/tasks/task-format';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'general', label: 'General' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'product', label: 'Product' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'operations', label: 'Operations' },
] as const;

export default function TemplatesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [templateTypeTab, setTemplateTypeTab] = useState<'tasks' | 'projects'>('tasks');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [projectTemplates, setProjectTemplates] = useState<ProjectTemplate[]>([]);
  const [taskTemplates, setTaskTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [useTaskTemplateId, setUseTaskTemplateId] = useState<string | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);

  // Project template launch dialog (replaces blocking window.prompt)
  const [projectTemplateToUse, setProjectTemplateToUse] = useState<ProjectTemplate | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingFromTemplate, setCreatingFromTemplate] = useState(false);
  const [createTemplateError, setCreateTemplateError] = useState<string | null>(null);

  const loadTemplates = useCallback(async () => {
    if (!activeWorkspaceId) {
      setProjectTemplates([]);
      setTaskTemplates([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const [projList, taskList] = await Promise.all([
        projectsApi.getTemplates(activeWorkspaceId),
        tasksApi.listTaskTemplates(activeWorkspaceId),
      ]);
      setProjectTemplates(Array.isArray(projList) ? projList : []);
      setTaskTemplates(Array.isArray(taskList) ? taskList : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load workspace templates.');
      setProjectTemplates([]);
      setTaskTemplates([]);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (projectTemplateToUse) {
      setNewProjectName(`${projectTemplateToUse.name} Project`);
      setCreateTemplateError(null);
    }
  }, [projectTemplateToUse]);

  const handleConfirmProjectTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !projectTemplateToUse) return;
    if (!newProjectName.trim()) {
      setCreateTemplateError('Project name is required.');
      return;
    }
    try {
      setCreatingFromTemplate(true);
      setCreateTemplateError(null);
      const created = await projectsApi.createProject(activeWorkspaceId, {
        name: newProjectName.trim(),
        description: projectTemplateToUse.description || undefined,
        icon: projectTemplateToUse.icon || '📁',
        color: projectTemplateToUse.color || '#4f46e5',
        templateId: projectTemplateToUse.id,
      });
      setProjectTemplateToUse(null);
      router.push(`/projects/${created.id}`);
    } catch (err: any) {
      setCreateTemplateError(err?.message || 'Failed to create project from template.');
    } finally {
      setCreatingFromTemplate(false);
    }
  };

  const filteredProjects =
    selectedCategory === 'all'
      ? projectTemplates
      : projectTemplates.filter((t) => (t.category || 'general').toLowerCase() === selectedCategory);

  const filteredTasks =
    selectedCategory === 'all'
      ? taskTemplates
      : taskTemplates.filter((t) => (t.category || 'general').toLowerCase() === selectedCategory);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex items-center gap-2.5">
            <LayoutTemplate className="h-5 w-5 text-primary-ink" aria-hidden="true" />
            <h1 className="text-xl font-medium tracking-tight text-foreground">
              Templates library
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Launch standardized tasks and projects from validated workspace, department, and personal blueprints.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setUseTaskTemplateId(null);
              setCreateTaskOpen(true);
            }}
          >
            <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
            Create task / save template
          </Button>
          <Button type="button" size="sm" onClick={() => setCreateProjectOpen(true)}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New project
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadTemplates()}>
            Retry
          </Button>
        </div>
      )}

      {/* Mode & Category Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2.5">
        <div role="tablist" aria-label="Template type" className="flex items-center gap-1.5">
          <button
            type="button"
            role="tab"
            aria-selected={templateTypeTab === 'tasks'}
            onClick={() => setTemplateTypeTab('tasks')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              templateTypeTab === 'tasks'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            Task templates ({taskTemplates.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={templateTypeTab === 'projects'}
            onClick={() => setTemplateTypeTab('projects')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
              templateTypeTab === 'projects'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
            )}
          >
            Project templates ({projectTemplates.length})
          </button>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={selectedCategory === cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={cn(
                'whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                selectedCategory === cat.id
                  ? 'border-border bg-surface text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
          <Skeleton className="h-44 rounded-xl" />
        </div>
      ) : templateTypeTab === 'tasks' ? (
        filteredTasks.length === 0 ? (
          <EmptyStatePanel
            variant="templates"
            title="No saved task templates yet"
            description="Open Create task in advanced mode and save any structured checklist, approval, or recurring configuration as a reusable blueprint."
            action={
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setUseTaskTemplateId(null);
                  setCreateTaskOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create task template
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredTasks.map((tmpl) => {
              const data = tmpl.parsedTemplate || {};
              return (
                <div
                  key={tmpl.id}
                  className="flex flex-col justify-between rounded-xl border border-border bg-surface p-5 transition-colors hover:border-border-strong"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline">
                          {humanize(tmpl.scopeType || 'WORKSPACE')}
                        </Badge>
                        {data.priority && (
                          <Badge variant="secondary">{priorityLabel(data.priority)}</Badge>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await tasksApi.deleteTaskTemplate(tmpl.id);
                          void loadTemplates();
                        }}
                        className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-surface-hover hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="Archive template"
                        aria-label={`Archive template ${tmpl.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-primary-ink">
                        <CheckSquare className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <h3 className="truncate text-[14px] font-medium text-foreground">
                        {tmpl.name}
                      </h3>
                    </div>

                    <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                      {tmpl.description || data.title || 'Reusable structured task configuration.'}
                    </p>
                  </div>

                  <div className="mt-4 border-t border-border-subtle pt-3.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setUseTaskTemplateId(tmpl.id);
                        setCreateTaskOpen(true);
                      }}
                      className="w-full"
                    >
                      <span>Create task from template</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredProjects.length === 0 ? (
        <EmptyStatePanel
          variant="templates"
          title="No saved project templates yet"
          description='Open any project settings or action menu and select "Save as Template" to store reusable project structures.'
          action={
            <Button type="button" size="sm" onClick={() => setCreateProjectOpen(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New project
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredProjects.map((tmpl) => {
            let taskCount = 0;
            try {
              taskCount = JSON.parse(tmpl.templateData || '{}')?.tasks?.length || 0;
            } catch {
              taskCount = 0;
            }
            return (
              <div
                key={tmpl.id}
                className="flex flex-col justify-between rounded-xl border border-border bg-surface p-5 transition-colors hover:border-border-strong"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline">{humanize(tmpl.category || 'general')}</Badge>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {taskCount} {taskCount === 1 ? 'task' : 'tasks'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-primary-ink">
                      <FolderKanban className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <h3 className="truncate text-[14px] font-medium text-foreground">
                      {tmpl.name}
                    </h3>
                  </div>

                  <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                    {tmpl.description || 'Reusable project structure template.'}
                  </p>
                </div>

                <div className="mt-4 border-t border-border-subtle pt-3.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setProjectTemplateToUse(tmpl)}
                    className="w-full"
                  >
                    <span>Use project template</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Non-blocking Project Template Name Dialog */}
      <Dialog
        open={Boolean(projectTemplateToUse)}
        onClose={() => {
          if (!creatingFromTemplate) setProjectTemplateToUse(null);
        }}
        title="Launch project from template"
        description={
          projectTemplateToUse
            ? `Create a new project seeded with "${projectTemplateToUse.name}".`
            : undefined
        }
        className="max-w-md"
      >
        <form onSubmit={handleConfirmProjectTemplate} className="space-y-4">
          {createTemplateError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{createTemplateError}</span>
            </div>
          )}

          <Input
            id="template-project-name"
            label="Project name *"
            value={newProjectName}
            onChange={(e) => setNewProjectName(e.target.value)}
            placeholder="e.g., Q4 Platform Launch"
            required
            autoFocus
          />

          <div className="flex items-center justify-end gap-2.5 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setProjectTemplateToUse(null)}
              disabled={creatingFromTemplate}
            >
              Cancel
            </Button>
            <Button type="submit" loading={creatingFromTemplate}>
              Create project
            </Button>
          </div>
        </form>
      </Dialog>

      {activeWorkspaceId && (
        <>
          <ProjectFormModal
            isOpen={createProjectOpen}
            onClose={() => setCreateProjectOpen(false)}
            workspaceId={activeWorkspaceId}
            currentUserId={user?.id}
            onSaved={(proj) => {
              if (proj?.id) router.push(`/projects/${proj.id}`);
            }}
          />

          <AdvancedAddTaskModal
            isOpen={createTaskOpen}
            onClose={() => {
              setCreateTaskOpen(false);
              setUseTaskTemplateId(null);
            }}
            workspaceId={activeWorkspaceId}
            defaultTemplateId={useTaskTemplateId}
            sourceModule="TEMPLATE"
            sourceRecordId={useTaskTemplateId || undefined}
            onTaskCreated={() => void loadTemplates()}
          />
        </>
      )}
    </div>
  );
}
