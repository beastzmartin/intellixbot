'use client';

import Link from 'next/link';
import { LayoutTemplate } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Project } from '@/lib/api/projects.api';
import { ProjectEmblem } from '@/components/projects/ProjectEmblem';
import type { ProjectsHub } from './useProjectsHub';

/** Pick a project template to start from. */
export function ProjectTemplatesPicker({ h }: { h: ProjectsHub }) {
  const { setFormOpen, setInitialTemplateId, setEditingProject, templatesModalOpen, setTemplatesModalOpen, workspaceTemplates, templatesLoading, workspace } = h;
  return (
    <>
      {/* Templates Picker Modal */}
      <Dialog open={templatesModalOpen} onOpenChange={(o) => !o && setTemplatesModalOpen(false)} className="max-w-lg">
        <DialogContent className="bg-surface border border-border rounded-xl p-0 overflow-hidden">
          <DialogHeader className="px-5 py-4 border-b border-border bg-muted/20">
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <LayoutTemplate className="h-4 w-4 text-primary" />
              <span>Project templates</span>
            </DialogTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Start a structured project with pre-configured task groups, tasks, and milestones.
            </p>
          </DialogHeader>
          <div className="p-5 max-h-[60vh] overflow-y-auto space-y-2.5">
            {templatesLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-14 rounded-lg" />
                <Skeleton className="h-14 rounded-lg" />
              </div>
            ) : workspaceTemplates.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground space-y-2">
                <p>No reusable templates saved in this workspace yet.</p>
                <p>Open any project menu and select &ldquo;Save as template&rdquo; to create one.</p>
              </div>
            ) : (
              workspaceTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-3 hover:border-border-strong transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ProjectEmblem icon={tpl.icon} color={tpl.color} name={tpl.name} size="sm" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground truncate">{tpl.name}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {tpl.description || `${tpl.category || 'general'} template`}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setTemplatesModalOpen(false);
                      setEditingProject(null);
                      setInitialTemplateId(tpl.id);
                      setFormOpen(true);
                    }}
                    className="h-7 px-2.5 text-xs shrink-0"
                  >
                    Use template
                  </Button>
                </div>
              ))
            )}
          </div>
          <DialogFooter className="px-5 py-3 border-t border-border bg-muted/20 flex items-center justify-between sm:justify-between">
            <Link
              href="/templates"
              className="text-xs font-medium text-primary hover:underline"
              onClick={() => setTemplatesModalOpen(false)}
            >
              Open full template library
            </Link>
            <Button type="button" variant="outline" size="sm" onClick={() => setTemplatesModalOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </>
  );
}
