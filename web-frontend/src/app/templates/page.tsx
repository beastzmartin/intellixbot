'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { LayoutTemplate, ArrowRight, Plus, CheckSquare, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { projectsApi, ProjectTemplate } from '@/lib/api/projects.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { ProjectFormModal } from '@/components/projects/ProjectFormModal';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';

export default function TemplatesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { activeWorkspaceId, workspaceEpoch } = useWorkspace();
  const [templateTypeTab, setTemplateTypeTab] = useState<'tasks' | 'projects'>('tasks');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [projectTemplates, setProjectTemplates] = useState<ProjectTemplate[]>([]);
  const [taskTemplates, setTaskTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [useTaskTemplateId, setUseTaskTemplateId] = useState<string | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);

  const loadTemplates = useCallback(async () => {
    if (!activeWorkspaceId) {
      setProjectTemplates([]);
      setTaskTemplates([]);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const [projList, taskList] = await Promise.all([
        projectsApi.getTemplates(activeWorkspaceId).catch(() => []),
        tasksApi.listTaskTemplates(activeWorkspaceId).catch(() => []),
      ]);
      setProjectTemplates(Array.isArray(projList) ? projList : []);
      setTaskTemplates(Array.isArray(taskList) ? taskList : []);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  const handleUseProjectTemplate = async (tmpl: ProjectTemplate) => {
    if (!activeWorkspaceId) return;
    const name = prompt('Enter a name for your new project:', `${tmpl.name} Project`);
    if (!name || !name.trim()) return;
    const created = await projectsApi.createProject(activeWorkspaceId, {
      name: name.trim(),
      description: tmpl.description || undefined,
      icon: tmpl.icon || '📁',
      color: tmpl.color || '#4f46e5',
      templateId: tmpl.id,
    });
    router.push(`/projects/${created.id}`);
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-foreground tracking-tight flex items-center space-x-2.5">
            <LayoutTemplate className="w-6 h-6 text-primary" />
            <span>Templates Library</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Launch tasks and projects from validated workspace, department, project, and personal templates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setUseTaskTemplateId(null);
              setCreateTaskOpen(true);
            }}
            className="gap-1.5 text-xs font-semibold"
          >
            <CheckSquare className="w-4 h-4 text-primary" />
            <span>Create Task / Save Template</span>
          </Button>
          <Button size="sm" onClick={() => setCreateProjectOpen(true)} className="gap-1.5 text-xs font-semibold">
            <Plus className="w-4 h-4" />
            <span>New Project</span>
          </Button>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTemplateTypeTab('tasks')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              templateTypeTab === 'tasks'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            Task Templates ({taskTemplates.length})
          </button>
          <button
            type="button"
            onClick={() => setTemplateTypeTab('projects')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              templateTypeTab === 'projects'
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted'
            }`}
          >
            Project Templates ({projectTemplates.length})
          </button>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto">
          {['all', 'general', 'engineering', 'product', 'marketing', 'operations'].map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold uppercase tracking-wider transition-all ${
                selectedCategory === cat
                  ? 'bg-muted text-foreground border border-border'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="p-8 text-center text-xs text-muted-foreground">Loading templates...</div>
      ) : templateTypeTab === 'tasks' ? (
        filteredTasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
            <CheckSquare className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
            <h3 className="text-sm font-semibold text-foreground">No saved task templates yet</h3>
            <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
              Open Add Task in Advanced mode and save any structured checklist, approval, or recurring setup as a reusable Task Template.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredTasks.map((tmpl) => {
              const data = tmpl.parsedTemplate || {};
              return (
                <Card key={tmpl.id} className="p-5 flex flex-col justify-between hover:border-primary/50 transition-all">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px] uppercase font-bold text-primary">
                          {tmpl.scopeType || 'WORKSPACE'}
                        </Badge>
                        {data.priority && (
                          <Badge variant="secondary" className="text-[10px]">
                            {data.priority}
                          </Badge>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await tasksApi.deleteTaskTemplate(tmpl.id);
                          loadTemplates();
                        }}
                        className="p-1 text-muted-foreground hover:text-destructive"
                        title="Archive template"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <span>{tmpl.icon || '📋'}</span>
                      <span>{tmpl.name}</span>
                    </h3>
                    <p className="text-xs text-muted-foreground line-clamp-3">
                      {tmpl.description || data.title || 'Reusable structured task configuration.'}
                    </p>
                  </div>

                  <div className="pt-4 mt-4 border-t border-border flex justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setUseTaskTemplateId(tmpl.id);
                        setCreateTaskOpen(true);
                      }}
                      className="text-xs gap-1.5 w-full hover:bg-primary hover:text-primary-foreground transition-colors"
                    >
                      <span>Create Task from Template</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : filteredProjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center bg-card/40">
          <LayoutTemplate className="w-10 h-10 text-muted-foreground mx-auto mb-2 opacity-50" />
          <h3 className="text-sm font-semibold text-foreground">No saved project templates yet</h3>
          <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
            Open any project&apos;s action menu or Settings tab and click &ldquo;Save as Template&rdquo; to build reusable blueprints.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredProjects.map((tmpl) => {
            let taskCount = 0;
            try {
              taskCount = JSON.parse(tmpl.templateData || '{}')?.tasks?.length || 0;
            } catch {
              taskCount = 0;
            }
            return (
              <Card key={tmpl.id} className="p-5 flex flex-col justify-between hover:border-primary/50 transition-all">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <Badge variant="outline" className="text-[10px] uppercase font-bold text-primary">
                      {tmpl.category}
                    </Badge>
                    <span className="text-[11px] font-mono text-muted-foreground">{taskCount} tasks</span>
                  </div>
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <span>{tmpl.icon || '📁'}</span>
                    <span>{tmpl.name}</span>
                  </h3>
                  <p className="text-xs text-muted-foreground line-clamp-3">
                    {tmpl.description || 'Reusable project structure template.'}
                  </p>
                </div>

                <div className="pt-4 mt-4 border-t border-border flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleUseProjectTemplate(tmpl)}
                    className="text-xs gap-1.5 w-full hover:bg-primary hover:text-primary-foreground transition-colors"
                  >
                    <span>Use Project Template</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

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
            onTaskCreated={() => loadTemplates()}
          />
        </>
      )}
    </div>
  );
}
