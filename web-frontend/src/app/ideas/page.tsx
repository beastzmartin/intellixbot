'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  CheckCircle2,
  Lightbulb,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { workspacesApi, WorkspaceIdea } from '@/lib/api/workspaces.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const STATUS_TABS = ['ALL', 'DRAFT', 'EXPLORING', 'PLANNED', 'CONVERTED', 'ARCHIVED'] as const;

const PRIORITY_BADGES: Record<string, 'destructive' | 'warning' | 'default' | 'secondary'> = {
  URGENT: 'destructive',
  HIGH: 'warning',
  MEDIUM: 'default',
  LOW: 'secondary',
};

export default function IdeasPage() {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch } = useWorkspace();

  const [ideas, setIdeas] = useState<WorkspaceIdea[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]>('ALL');
  const [search, setSearch] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Product');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [tagsInput, setTagsInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [convertingIdea, setConvertingIdea] = useState<WorkspaceIdea | null>(null);

  const loadIdeas = useCallback(async () => {
    if (!activeWorkspaceId) {
      setIdeas([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await workspacesApi.listIdeas(activeWorkspaceId).catch(() => []);
      setIdeas(Array.isArray(list) ? list : []);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, workspaceEpoch]);

  useEffect(() => {
    void loadIdeas();
  }, [loadIdeas]);

  const filteredIdeas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ideas.filter((idea) => {
      if (statusFilter !== 'ALL' && idea.status !== statusFilter) return false;
      if (!q) return true;
      return (
        idea.title.toLowerCase().includes(q) ||
        (idea.description || '').toLowerCase().includes(q) ||
        (idea.category || '').toLowerCase().includes(q) ||
        (idea.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [ideas, statusFilter, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !title.trim()) return;
    setSaving(true);
    setError('');
    try {
      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await workspacesApi.createIdea(activeWorkspaceId, {
        title: title.trim(),
        description: description.trim() || undefined,
        category: category.trim() || 'General',
        status: 'DRAFT',
        priority,
        tags,
      });
      setTitle('');
      setDescription('');
      setTagsInput('');
      setCreateOpen(false);
      await loadIdeas();
    } catch (err: any) {
      setError(err?.message || 'Unable to save idea.');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (idea: WorkspaceIdea, nextStatus: string) => {
    if (!activeWorkspaceId) return;
    try {
      await workspacesApi.updateIdea(activeWorkspaceId, idea.id, { status: nextStatus });
      await loadIdeas();
    } catch {
      // Soft fail
    }
  };

  const handleDelete = async (ideaId: string) => {
    if (!activeWorkspaceId) return;
    try {
      await workspacesApi.deleteIdea(activeWorkspaceId, ideaId);
      setIdeas((prev) => prev.filter((item) => item.id !== ideaId));
    } catch {
      // Soft fail
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-foreground">
            <Lightbulb className="h-6 w-6 text-amber-500" />
            <span>Ideas Backlog</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Capture concepts in{' '}
            <span className="font-semibold text-foreground">{activeWorkspace?.name || 'workspace'}</span> and
            convert validated ideas directly into actionable tasks.
          </p>
        </div>

        <Button size="sm" onClick={() => setCreateOpen((v) => !v)} className="gap-1.5">
          <Plus className="h-4 w-4" />
          Capture Idea
        </Button>
      </div>

      {createOpen && (
        <Card className="border-primary/30 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-primary" />
              New Workspace Idea
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-3">
              {error && (
                <div className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-600">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Idea headline..."
                    required
                  />
                </div>
                <div className="flex gap-2">
                  <Input
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Category"
                  />
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as any)}
                    className="h-10 rounded-xl border border-border bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                </div>
              </div>

              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Notes, hypothesis, or context..."
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
              />

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <Input
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="Tags (comma separated, e.g. UX, Q4, Growth)"
                  className="sm:max-w-sm"
                />
                <div className="flex items-center gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={saving}>
                    Save Idea
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={cn(
                'rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors',
                statusFilter === tab
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-surface text-muted-foreground border border-border hover:text-foreground',
              )}
            >
              {tab === 'ALL' ? `All (${ideas.length})` : tab}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ideas or tags..."
            className="h-9 pl-8 text-xs"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      ) : filteredIdeas.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center">
            <Lightbulb className="mx-auto h-10 w-10 text-muted-foreground/50" />
            <h3 className="mt-3 text-sm font-bold text-foreground">No ideas match your filter</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Jot down brainstorms here before turning them into tracked workspace tasks.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredIdeas.map((idea) => (
            <Card key={idea.id} className="flex flex-col justify-between">
              <CardHeader className="space-y-2 p-5 pb-3">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant={PRIORITY_BADGES[idea.priority] || 'secondary'} className="text-[10px]">
                    {idea.priority}
                  </Badge>
                  <select
                    value={idea.status}
                    onChange={(e) => void handleStatusChange(idea, e.target.value)}
                    className="rounded-lg border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground"
                  >
                    <option value="DRAFT">Draft</option>
                    <option value="EXPLORING">Exploring</option>
                    <option value="PLANNED">Planned</option>
                    <option value="CONVERTED">Converted</option>
                    <option value="ARCHIVED">Archived</option>
                  </select>
                </div>

                <CardTitle className="text-base leading-snug">{idea.title}</CardTitle>
                {idea.description && (
                  <p className="line-clamp-3 text-xs text-muted-foreground">{idea.description}</p>
                )}

                <div className="flex flex-wrap gap-1 pt-1">
                  <Badge variant="outline" className="text-[10px]">
                    {idea.category || 'General'}
                  </Badge>
                  {(idea.tags || []).map((tag) => (
                    <Badge key={tag} variant="secondary" className="text-[10px]">
                      #{tag}
                    </Badge>
                  ))}
                </div>
              </CardHeader>

              <CardContent className="flex items-center justify-between gap-2 border-t border-border p-4 pt-3">
                {idea.linkedTaskId ? (
                  <Link
                    href={`/tasks/${idea.linkedTaskId}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600 hover:underline"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    View Linked Task
                  </Link>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConvertingIdea(idea)}
                    className="gap-1.5 text-xs"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 text-primary" />
                    Convert to Task
                  </Button>
                )}

                <button
                  type="button"
                  onClick={() => void handleDelete(idea.id)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600"
                  title="Delete idea"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {convertingIdea && (
        <AdvancedAddTaskModal
          isOpen={true}
          onClose={() => setConvertingIdea(null)}
          workspaceId={activeWorkspaceId || undefined}
          sourceModule="IDEA"
          sourceRecordId={convertingIdea.id}
          ideaDraft={{
            id: convertingIdea.id,
            title: convertingIdea.title,
            description: convertingIdea.description || undefined,
            tags: Array.isArray(convertingIdea.tags) ? convertingIdea.tags : [],
          }}
          onTaskCreated={async (createdTask) => {
            if (activeWorkspaceId) {
              await workspacesApi
                .updateIdea(activeWorkspaceId, convertingIdea.id, {
                  status: 'CONVERTED',
                  linkedTaskId: createdTask?.id || null,
                })
                .catch(() => null);
              await loadIdeas();
            }
            setConvertingIdea(null);
          }}
        />
      )}
    </div>
  );
}
