'use client';

/** New and edit idea, laid out like the Assign New Task panel: borderless title, two columns, sticky footer. */
import React, { useEffect, useRef, useState } from 'react';
import { Lightbulb, Paperclip, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Idea, IdeaInput, IdeaMeta, IdeaPriority, IdeaVisibility, ideasApi } from '@/lib/api/ideas.api';
import { projectsApi } from '@/lib/api/projects.api';
import { formatBytes, titleCase } from '@/lib/ideas/helpers';
import { ConversionDraft, ConversionFields, EMPTY_CONVERSION, conversionProblem, toConversionSettings } from './ConversionFields';
import { RichText, TagInput, VISIBILITY, errorText, fieldClass } from './IdeaShared';
import { aiIdeasApi, type IdeaAiContext } from '@/lib/api/ai-ideas.api';
import { clean, composeDescription } from '@/lib/ideas/ai-ideas';
import { plainExcerpt } from '@/lib/ideas/helpers';
import { ComposerAiBar, type AiFillNote } from '@/components/tasks/composer/ComposerAiBar';

export interface IdeaFormDefaults {
  title?: string;
  /** From the AI idea composer: the person reviews everything before saving */
  description?: string;
  category?: string;
  priority?: IdeaPriority;
  tags?: string[];
  visibility?: IdeaVisibility;
  departmentIds?: string[];
  stageId?: string;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved: (idea: Idea, notice?: string) => void;
  workspaceId: string;
  meta: IdeaMeta;
  idea?: Idea | null;
  defaults?: IdeaFormDefaults;
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <p className="mb-1 text-xs font-semibold text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

export function IdeaFormModal({ open, onClose, onSaved, workspaceId, meta, idea, defaults }: Props) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [assigneeId, setAssigneeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [teamAssign, setTeamAssign] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [priority, setPriority] = useState<IdeaPriority>('MEDIUM');
  const [category, setCategory] = useState('GENERAL');
  const [visibility, setVisibility] = useState<IdeaVisibility>('PRIVATE');
  const [shared, setShared] = useState<string[]>([]);
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [reviewerId, setReviewerId] = useState('');
  const [conversion, setConversion] = useState<ConversionDraft>(EMPTY_CONVERSION);
  const [files, setFiles] = useState<File[]>([]);
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const initial = useRef('');

  // AI inside the form (new ideas only): hidden when the workspace or person has no idea AI
  const [aiCtx, setAiCtx] = useState<IdeaAiContext | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNote, setAiNote] = useState<AiFillNote | null>(null);
  const [aiUndo, setAiUndo] = useState<{ title: string; description: string; category: string; priority: IdeaPriority; tags: string[] } | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const aiAvailable = !idea && Boolean(aiCtx?.available && aiCtx.features.structure.available && aiCtx.permissions.create);

  useEffect(() => {
    if (!open || idea) return;
    let live = true;
    setAiCtx(null);
    aiIdeasApi.context(workspaceId).then((c) => live && setAiCtx(c)).catch(() => live && setAiCtx(null));
    return () => {
      live = false;
    };
  }, [open, idea, workspaceId]);

  /** "Fill with AI": structures what was typed (or said) into this same form; nothing is saved until Save. */
  const fillWithAi = async (override?: string) => {
    const text = (override ?? [title.trim(), plainExcerpt(description)].filter(Boolean).join('\n')).trim();
    if (!text || aiBusy) return;
    const max = aiCtx?.limits.maxInputChars;
    if (max && text.length > max) {
      setAiError(`That is longer than AI can read at once (${max} characters). Shorten it and try again.`);
      return;
    }
    setAiBusy(true);
    setAiError(null);
    try {
      const r = await aiIdeasApi.structure(workspaceId, { text });
      const d = r.idea;
      setAiUndo({ title, description, category, priority, tags });
      setTitle(d.title.trim().slice(0, 255) || title);
      setDescription(
        composeDescription({ ...d, expectedBenefits: clean(d.expectedBenefits), risks: clean(d.risks), nextSteps: clean(d.nextSteps), openQuestions: clean(d.openQuestions) }),
      );
      setCategory(d.category || 'GENERAL');
      setPriority(d.priority);
      const nextTags = clean(d.tags).slice(0, 20);
      if (nextTags.length) setTags(nextTags);
      setAiNote({ summary: 'the title, description, category, priority and tags', warnings: [] });
      // The word-based duplicate check: no AI call, only ideas this person can see
      aiIdeasApi
        .similar(workspaceId, { draft: { title: d.title, description: d.summary } })
        .then((sim) => {
          const top = sim.matches.slice(0, 3);
          if (top.length)
            setAiNote((n) =>
              n && {
                ...n,
                warnings: top.map((m) => ({ field: 'title', code: 'SIMILAR', severity: 'info' as const, message: `Similar idea already here: "${m.title}"` })),
              },
            );
        })
        .catch(() => undefined);
    } catch (err) {
      setAiError(errorText(err, 'AI could not structure the idea. Your text is still here; try again.'));
    } finally {
      setAiBusy(false);
    }
  };

  const snapshot = () => JSON.stringify([title, description, tags, assigneeId, departmentId, projectId, visibility, shared, files.length]);

  useEffect(() => {
    if (!open) return;
    const next = {
      title: idea?.title || defaults?.title || '',
      description: idea?.description || defaults?.description || '',
      tags: idea?.tags || defaults?.tags || [],
      assigneeId: idea?.assigneeId || '',
      departmentId: idea?.departmentId || '',
      projectId: idea?.projectId || '',
      visibility: idea?.visibility || defaults?.visibility || 'PRIVATE',
      shared: idea?.sharedDepartments.map((d) => d.id) || defaults?.departmentIds || [],
    };
    setTitle(next.title);
    setDescription(next.description);
    setTags(next.tags);
    setAssigneeId(next.assigneeId);
    setDepartmentId(next.departmentId);
    setTeamAssign(Boolean(idea?.assignDepartmentMembers));
    setProjectId(next.projectId);
    setPriority(idea?.priority || defaults?.priority || 'MEDIUM');
    setCategory(idea?.category || defaults?.category || 'GENERAL');
    setVisibility(next.visibility);
    setShared(next.shared);
    setRequiresApproval(Boolean(idea?.requiresApproval));
    setReviewerId(idea?.reviewerId || '');
    setConversion(EMPTY_CONVERSION);
    setFiles([]);
    setError('');
    setAiError(null);
    setAiNote(null);
    setAiUndo(null);
    setVoiceOpen(false);
    initial.current = JSON.stringify([next.title, next.description, next.tags, next.assigneeId, next.departmentId, next.projectId, next.visibility, next.shared, 0]);
  }, [open, idea?.id]);

  useEffect(() => {
    if (!open) return;
    projectsApi.getProjects(workspaceId).then((list) => setProjects(Array.isArray(list) ? list : [])).catch(() => setProjects([]));
  }, [open, workspaceId]);

  const close = () => {
    if (saving) return;
    if (snapshot() !== initial.current && !window.confirm('Discard your changes?')) return;
    onClose();
  };

  const canShare = idea ? idea.capabilities.share : meta.permissions.share;
  const problem = !title.trim()
    ? 'Add a title.'
    : visibility === 'DEPARTMENTS' && !shared.length
      ? 'Choose at least one department.'
      : conversionProblem(conversion, visibility === 'PRIVATE');

  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    const input: IdeaInput = {
      title: title.trim(),
      description: description.trim() || null,
      tags,
      priority,
      category: category.trim() || 'GENERAL',
      assigneeId: assigneeId || null,
      departmentId: departmentId || (visibility === 'DEPARTMENTS' ? shared[0] : null),
      assignDepartmentMembers: teamAssign && Boolean(departmentId),
      projectId: projectId || null,
      requiresApproval,
      ...(canShare ? { visibility, departmentIds: visibility === 'DEPARTMENTS' ? shared : [] } : {}),
    };
    try {
      let saved: Idea;
      if (idea) saved = await ideasApi.update(workspaceId, idea.id, input);
      else {
        saved = await ideasApi.create(workspaceId, {
          ...input,
          ...(reviewerId ? { reviewerId } : {}),
          ...(defaults?.stageId ? { stageId: defaults.stageId } : {}),
          ...(conversion.mode !== 'MANUAL' ? { conversion: toConversionSettings(conversion) } : {}),
        });
      }
      // The idea is saved at this point; a failed file is reported, not hidden
      const failed: string[] = [];
      for (const file of files) await ideasApi.upload(workspaceId, saved.id, file).catch(() => failed.push(file.name));
      onSaved(saved, failed.length ? `Saved, but these files did not upload: ${failed.join(', ')}` : undefined);
      onClose();
    } catch (err) {
      setError(errorText(err, 'Unable to save the idea.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog isOpen={open} onClose={close} variant="side" ariaLabel={idea ? 'Edit idea' : 'New idea'} className="max-w-2xl">
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-card px-5 py-3.5">
        <h2 className="flex items-center gap-2.5 text-base font-bold">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary/10 text-primary"><Lightbulb className="h-4 w-4" /></span>
          {idea ? 'Edit Idea' : 'New Idea'}
        </h2>
        <button type="button" aria-label="Close" onClick={close} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover">
          <X className="h-5 w-5" />
        </button>
      </div>
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); }}>
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">{error}</p>}
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={255} aria-label="Idea title"
            placeholder={aiAvailable ? 'What is the idea? Or describe it roughly' : 'What is the idea?'} className="w-full bg-transparent text-xl font-bold placeholder:text-muted-foreground focus:outline-hidden focus-visible:outline-none" />
          {aiAvailable && aiCtx && (
            <ComposerAiBar
              workspaceId={workspaceId}
              busy={aiBusy}
              error={aiError}
              canFill={Boolean(title.trim() || plainExcerpt(description))}
              voice={aiCtx.features.voice.available ? { maxSeconds: aiCtx.limits.maxAudioSeconds, maxBytes: aiCtx.limits.maxAudioBytes } : null}
              voiceOpen={voiceOpen}
              onToggleVoice={() => setVoiceOpen((v) => !v)}
              onFill={() => void fillWithAi()}
              onTranscript={(text) => {
                setVoiceOpen(false);
                // Keep what was said in the form, so nothing is lost if the AI call fails
                setDescription([description.trim(), text.trim()].filter(Boolean).join('\n\n'));
                void fillWithAi([title.trim(), plainExcerpt(description), text.trim()].filter(Boolean).join('\n'));
              }}
              transcribeWith={(blob, name, lang) => aiIdeasApi.transcribe(workspaceId, blob, name, lang)}
              hint="Write it roughly or say it; AI shapes it into a clear idea. Nothing is shared until you save."
              finishVerb="save"
              note={aiNote}
              onUndo={() => {
                if (aiUndo) {
                  setTitle(aiUndo.title);
                  setDescription(aiUndo.description);
                  setCategory(aiUndo.category);
                  setPriority(aiUndo.priority);
                  setTags(aiUndo.tags);
                }
                setAiUndo(null);
                setAiNote(null);
              }}
              onDismissNote={() => setAiNote(null)}
            />
          )}
          <RichText value={description} onChange={setDescription} placeholder="Describe the problem, the idea and why it matters" />

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Visibility">
              <select className={fieldClass} value={visibility} disabled={!canShare} aria-label="Visibility"
                onChange={(e) => setVisibility(e.target.value as IdeaVisibility)}>
                {(Object.keys(VISIBILITY) as IdeaVisibility[]).map((key) => (
                  <option key={key} value={key}
                    disabled={(key === 'DEPARTMENTS' && !meta.departments.some((d) => d.canShare)) || (key === 'PRIVATE' && Boolean(idea) && idea!.visibility !== 'PRIVATE' && !idea!.capabilities.share)}>
                    {VISIBILITY[key].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority">
              <select className={fieldClass} value={priority} aria-label="Priority" onChange={(e) => setPriority(e.target.value as IdeaPriority)}>
                {['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}
              </select>
            </Field>
            {visibility === 'DEPARTMENTS' && (
              <Field label="Share with departments" wide>
                <div className="flex flex-wrap gap-1.5">
                  {meta.departments.filter((d) => d.canShare || shared.includes(d.id)).map((d) => {
                    const on = shared.includes(d.id);
                    return (
                      <button key={d.id} type="button" aria-pressed={on} disabled={!canShare}
                        onClick={() => setShared(on ? shared.filter((x) => x !== d.id) : [...shared, d.id])}
                        className={`rounded-lg border px-2.5 py-1 text-xs ${on ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border text-muted-foreground hover:bg-surface-hover'}`}>
                        {d.name}
                      </button>
                    );
                  })}
                </div>
              </Field>
            )}
            <Field label="Assignee">
              <select className={fieldClass} value={assigneeId} aria-label="Assignee" onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">Unassigned</option>
                {meta.members.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
              </select>
            </Field>
            <Field label="Department">
              <select className={fieldClass} value={departmentId} aria-label="Department" onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">None</option>
                {meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              {departmentId && (
                <label className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={teamAssign} onChange={(e) => setTeamAssign(e.target.checked)} />
                  Assign the task to the whole department
                </label>
              )}
            </Field>
            <Field label="Related project (optional)">
              <select className={fieldClass} value={projectId} aria-label="Related project" onChange={(e) => setProjectId(e.target.value)}>
                <option value="">No project</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
            <Field label="Category">
              <input className={fieldClass} list="idea-categories" value={category} maxLength={60} aria-label="Category"
                onChange={(e) => setCategory(e.target.value)} />
              <datalist id="idea-categories">{meta.categories.map((c) => <option key={c} value={c} />)}</datalist>
            </Field>
            <Field label="Tags" wide><TagInput value={tags} onChange={setTags} suggestions={meta.tags} /></Field>

            <Field label="Review">
              <label className="flex h-9 items-center gap-2 text-sm">
                <input type="checkbox" checked={requiresApproval || conversion.mode === 'AFTER_APPROVAL'}
                  disabled={conversion.mode === 'AFTER_APPROVAL' || Boolean(idea && idea.requiresApproval && idea.reviewStatus !== 'NONE' && !idea.capabilities.review && !meta.isAdmin)}
                  onChange={(e) => setRequiresApproval(e.target.checked)} />
                Needs approval before conversion
              </label>
              {!idea && (requiresApproval || conversion.mode === 'AFTER_APPROVAL') && visibility !== 'PRIVATE' && (
                <select className={`${fieldClass} mt-1.5`} value={reviewerId} aria-label="Reviewer" onChange={(e) => setReviewerId(e.target.value)}>
                  <option value="">Any eligible reviewer</option>
                  {meta.members.filter((m) => m.canReview).map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
                </select>
              )}
            </Field>
            {!idea && meta.permissions.schedule && meta.permissions.createTask && (
              <Field label="Task conversion">
                <ConversionFields value={conversion} onChange={setConversion} isPrivate={visibility === 'PRIVATE'} />
              </Field>
            )}
            <Field label="Attachments" wide>
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-3 text-xs text-muted-foreground hover:bg-surface-hover focus-within:ring-2 focus-within:ring-primary/40">
                <Paperclip className="h-4 w-4" /> Add files (up to 25 MB each)
                <input type="file" multiple className="sr-only"
                  onChange={(e) => { setFiles([...files, ...Array.from(e.target.files || [])]); e.target.value = ''; }} />
              </label>
              {files.map((f, i) => (
                <p key={`${f.name}-${i}`} className="mt-1 flex items-center justify-between text-xs">
                  <span className="truncate">{f.name} <span className="text-muted-foreground">{formatBytes(f.size)}</span></span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5" /></button>
                </p>
              ))}
            </Field>
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-5 py-3">
          <span className="hidden text-xs text-muted-foreground sm:block">Ctrl or ⌘ + Enter saves</span>
          <div className="flex w-full justify-end gap-2 sm:w-auto">
            <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!title.trim()}>{idea ? 'Save Changes' : 'Save Idea'}</Button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
