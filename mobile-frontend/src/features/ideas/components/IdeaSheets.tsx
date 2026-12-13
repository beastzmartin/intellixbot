/** Confirmation and editing sheets of one idea. Each write is sent once and its refusal is shown. */

import React, {useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import type {ApiError} from '../../../api/client';
import type {ScopedWriteResult} from '../../../api/scoped';
import {ChipGroup as Chips, Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Sheet, SheetRow} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import {classifyFailure} from '../../approvals/logic';
import type {ConfirmedScope} from '../../workspaces/types';
import {assignIdeaReviewer, decideIdeaReview, scheduleIdeaConversion, submitIdeaForReview, updateIdea} from '../api/ideasApi';
import {ideasChanged} from '../bus';
import {parseTags, REVIEW_ACTIONS, VISIBILITY_LABEL, type ReviewDecision} from '../logic';
import type {IdeaItem, IdeaMeta, IdeaPriority, IdeaVisibility} from '../types';

export type Outcome = (message: string, tone: 'success' | 'warning' | 'danger') => void;

/** One write at a time; a stale or refused one refetches and says why. */
export function useIdeaWrite(scope: ConfirmedScope, onOutcome: Outcome) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (send: () => Promise<ScopedWriteResult<unknown>>, done: string): Promise<boolean> => {
    if (sending.current) {
      return false;
    }
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const {result, stillCurrent} = await send();
      if (!stillCurrent) {
        return false;
      }
      if (result.ok) {
        ideasChanged(scope);
        if (done !== '') {
          onOutcome(done, 'success');
        }
        return true;
      }
      const f = classifyFailure(result as ApiError);
      if (f.refetch) {
        ideasChanged(scope);
        onOutcome(f.message, 'warning');
      } else {
        onOutcome(f.message, 'danger');
      }
      setError(f.message);
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return {run, busy, error, setError};
}

interface Base {
  scope: ConfirmedScope;
  idea: IdeaItem;
  onClose: () => void;
  onOutcome: Outcome;
}

export function ReviewDecisionSheet({scope, idea, decision, onClose, onOutcome}: Base & {decision: ReviewDecision}): React.JSX.Element {
  const tokens = useTheme();
  const def = REVIEW_ACTIONS[decision];
  const [comment, setComment] = useState('');
  const w = useIdeaWrite(scope, onOutcome);
  const send = async () => {
    if (def.noteRequired && comment.trim() === '') {
      w.setError(`${def.noteLabel} is required.`);
      return;
    }
    const ok = await w.run(() => decideIdeaReview(scope, idea.id, {decision, ...(comment.trim() !== '' ? {comment: comment.trim()} : {})}), def.done);
    if (ok) {
      onClose();
    }
  };
  return (
    <Sheet
      title={def.title}
      onClose={onClose}
      dismissDisabled={w.busy}
      footer={
        <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>
          {w.error != null && <Notice tone="danger" text={w.error} />}
          <Button label={def.label} size="lg" variant={decision === 'REJECT' ? 'destructive' : 'primary'} loading={w.busy} onPress={() => void send()} />
        </View>
      }
    >
      <View style={styles.body}>
        <Text variant="bodyMd">{idea.title}</Text>
        <TextField label={def.noteLabel} tone="canvas" value={comment} onChangeText={setComment} multiline maxLength={2000} />
      </View>
    </Sheet>
  );
}

/** Submit for review, or change who reviews. Reviewers offered are those the server marks as able to review. */
export function ReviewerSheet({scope, idea, meta, mode, onClose, onOutcome}: Base & {meta: IdeaMeta | null; mode: 'submit' | 'assign'}): React.JSX.Element {
  const tokens = useTheme();
  const [reviewer, setReviewer] = useState<string | null>(idea.reviewerId ?? null);
  const [note, setNote] = useState('');
  const w = useIdeaWrite(scope, onOutcome);
  const people = (meta?.members ?? []).filter(m => m.canReview && m.id !== idea.authorId);
  const send = async () => {
    const ok = await w.run(
      () => (mode === 'submit' ? submitIdeaForReview(scope, idea.id, note.trim() || undefined, reviewer ?? undefined) : assignIdeaReviewer(scope, idea.id, reviewer)),
      mode === 'submit' ? 'Sent for review.' : 'Reviewer updated.',
    );
    if (ok) {
      onClose();
    }
  };
  return (
    <Sheet
      title={mode === 'submit' ? 'Submit for review' : 'Choose reviewer'}
      onClose={onClose}
      dismissDisabled={w.busy}
      footer={
        <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>
          {w.error != null && <Notice tone="danger" text={w.error} />}
          <Button label={mode === 'submit' ? 'Submit for review' : 'Save reviewer'} size="lg" loading={w.busy} onPress={() => void send()} />
        </View>
      }
    >
      <View style={styles.body}>
        <View>
          <SheetRow label="Any eligible reviewer" selected={reviewer == null} onPress={() => setReviewer(null)} />
          {people.map(p => (
            <SheetRow key={p.id} label={p.displayName ?? 'Member'} selected={reviewer === p.id} onPress={() => setReviewer(p.id)} />
          ))}
        </View>
        {mode === 'submit' && <TextField label="Note for the reviewer (optional)" tone="canvas" value={note} onChangeText={setNote} multiline maxLength={2000} />}
      </View>
    </Sheet>
  );
}

export function IdeaEditSheet({scope, idea, meta, onClose, onOutcome}: Base & {meta: IdeaMeta | null}): React.JSX.Element {
  const tokens = useTheme();
  const [title, setTitle] = useState(idea.title);
  const [description, setDescription] = useState(idea.description ?? '');
  const [category, setCategory] = useState(idea.category);
  const [priority, setPriority] = useState<IdeaPriority>(idea.priority);
  const [tags, setTags] = useState(idea.tags.join(', '));
  const [visibility, setVisibility] = useState<IdeaVisibility>(idea.visibility);
  const [departments, setDepartments] = useState<string[]>(idea.sharedDepartments.map(d => d.id));
  const [showMore, setShowMore] = useState(false);
  const w = useIdeaWrite(scope, onOutcome);
  const canShare = idea.capabilities?.share === true;
  const options = meta?.departments.filter(d => d.canShare || departments.includes(d.id)) ?? [];

  const save = async () => {
    if (title.trim() === '') {
      w.setError('A title is required.');
      return;
    }
    if (canShare && visibility === 'DEPARTMENTS' && departments.length === 0) {
      w.setError('Choose at least one department.');
      return;
    }
    const ok = await w.run(
      () =>
        updateIdea(scope, idea.id, {
          title: title.trim(),
          description: description.trim() || null,
          category: category.trim() || 'GENERAL',
          priority,
          tags: parseTags(tags),
          ...(canShare ? {visibility, ...(visibility === 'DEPARTMENTS' ? {departmentIds: departments} : {})} : {}),
        }),
      'Idea saved.',
    );
    if (ok) {
      onClose();
    }
  };

  return (
    <Sheet
      title="Edit idea"
      onClose={onClose}
      dismissDisabled={w.busy}
      footer={
        <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>
          {w.error != null && <Notice tone="danger" text={w.error} />}
          <Button label="Save changes" size="lg" loading={w.busy} onPress={() => void save()} />
        </View>
      }
    >
      <View style={styles.body}>
        <TextField label="Title" tone="canvas" value={title} onChangeText={setTitle} maxLength={200} />
        <TextField label="Description" tone="canvas" value={description} onChangeText={setDescription} multiline />
        <Chips label="Priority" value={priority} onChange={setPriority} options={[{value: 'LOW', label: 'Low'}, {value: 'MEDIUM', label: 'Medium'}, {value: 'HIGH', label: 'High'}, {value: 'URGENT', label: 'Urgent'}]} />
        <MoreOptionsToggle
          label="More options"
          summary={[category.trim() || 'GENERAL', canShare ? (VISIBILITY_LABEL[visibility] ?? visibility) : null].filter(Boolean).join(' · ')}
          expanded={showMore}
          onToggle={() => setShowMore(v => !v)}
        >
          <TextField label="Category" tone="canvas" value={category} onChangeText={setCategory} autoCapitalize="characters" />
          <TextField label="Tags (comma separated)" tone="canvas" value={tags} onChangeText={setTags} />
          {canShare && (
            <Chips label="Visibility" value={visibility} onChange={setVisibility} options={(['PRIVATE', 'WORKSPACE', 'DEPARTMENTS'] as const).map(v => ({value: v, label: VISIBILITY_LABEL[v] as string}))} />
          )}
          {canShare && visibility === 'DEPARTMENTS' && (
            <View>
              {options.map(d => (
                <SheetRow key={d.id} label={d.name} selected={departments.includes(d.id)} onPress={() => setDepartments(departments.includes(d.id) ? departments.filter(x => x !== d.id) : [...departments, d.id])} />
              ))}
            </View>
          )}
        </MoreOptionsToggle>
      </View>
    </Sheet>
  );
}

export function ScheduleSheet({scope, idea, onClose, onOutcome}: Base): React.JSX.Element {
  const tokens = useTheme();
  const [mode, setMode] = useState<'AFTER_DAYS' | 'AFTER_APPROVAL'>('AFTER_APPROVAL');
  const [days, setDays] = useState('7');
  const [confirmShare, setConfirmShare] = useState(false);
  const w = useIdeaWrite(scope, onOutcome);
  const save = async () => {
    const n = Number(days);
    if (mode === 'AFTER_DAYS' && !(Number.isInteger(n) && n >= 1)) {
      w.setError('Enter a number of days.');
      return;
    }
    const ok = await w.run(
      () => scheduleIdeaConversion(scope, idea.id, {mode, ...(mode === 'AFTER_DAYS' ? {afterDays: n} : {}), ...(confirmShare ? {confirmShare: true} : {})}),
      'Conversion scheduled.',
    );
    if (ok) {
      onClose();
    }
  };
  return (
    <Sheet
      title="Schedule conversion to task"
      onClose={onClose}
      dismissDisabled={w.busy}
      footer={
        <View style={[styles.footer, {borderTopColor: tokens.hairline}]}>
          {w.error != null && <Notice tone="danger" text={w.error} />}
          <Button label="Schedule" size="lg" loading={w.busy} onPress={() => void save()} />
        </View>
      }
    >
      <View style={styles.body}>
        <Chips label="When" value={mode} onChange={setMode} options={[{value: 'AFTER_APPROVAL', label: 'After approval'}, {value: 'AFTER_DAYS', label: 'After some days'}]} />
        {mode === 'AFTER_DAYS' && <TextField label="Days from now" tone="canvas" value={days} onChangeText={setDays} keyboardType="number-pad" />}
        {idea.visibility === 'PRIVATE' && (
          <SheetRow label="Share this private idea through the task" selected={confirmShare} onPress={() => setConfirmShare(!confirmShare)} />
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  footer: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm, gap: spacing.sm},
});
