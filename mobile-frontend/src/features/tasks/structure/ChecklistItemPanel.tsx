/**
 * One checklist item's expanded actions (repo unit 11): edit, duplicate,
 * archive / restore, delete, submit proof, submissions and review. Each action
 * calls the endpoint that owns it (checklist-items/{id}…). Configure-level
 * fields (required, proof, approval) are offered only with `checklist.configure`.
 * Proof files need a server storage key, so a file is attached by its stored
 * file id (GET /files/assets/{id}), which works without a device picker.
 * After a competing review the submissions and checklist are re-read.
 */

import React, {useCallback, useState} from 'react';
import {StyleSheet, Switch, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchFileAsset} from '../api/collaboration';
import {
  checklistItemAction,
  deleteChecklistItem,
  fetchChecklistSubmissions,
  reviewChecklistItem,
  submitChecklistProof,
  updateChecklistItem,
  type ChecklistProofFile,
} from '../api/unit11';
import type {ChecklistItemFull, ChecklistSubmission} from '../api/unit11Schemas';
import {mediaTypeFor, proofStatusLabel} from '../collab/completionRules';
import {validateUpload} from '../collab/uploadRules';

type Write = Promise<{result: {ok: boolean; problem?: {detail?: string | undefined; fieldIssues?: Array<{message: string}> | undefined}}; stillCurrent: boolean}>;

export function ChecklistItemPanel({
  scope,
  item,
  onChanged,
}: {
  scope: ConfirmedScope;
  item: ChecklistItemFull;
  onChanged: () => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canEdit = useCapability('checklist.edit', scope) === 'allowed';
  const canConfigure = useCapability('checklist.configure', scope) === 'allowed';
  const canProof = useCapability('checklist.toggle', scope) === 'allowed';
  const canReview = useCapability('checklist.review', scope) === 'allowed';
  const canFiles = useCapability('files.workspace', scope) === 'allowed';
  const [mode, setMode] = useState<'none' | 'edit' | 'proof'>('none');
  const [title, setTitle] = useState(item.title);
  const [instructions, setInstructions] = useState(item.instructions ?? '');
  const [isRequired, setIsRequired] = useState(item.isRequired !== false);
  const [proofRequired, setProofRequired] = useState(item.proofRequired === true);
  const [comment, setComment] = useState('');
  const [assetId, setAssetId] = useState('');
  const [files, setFiles] = useState<ChecklistProofFile[]>([]);
  const [reviewNote, setReviewNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const subs = useScopedQuery<ChecklistSubmission[]>({
    scope,
    key: ['checklist-submissions', item.id],
    enabled: canReview || canProof || canEdit,
    load: useCallback((signal: AbortSignal) => fetchChecklistSubmissions(scope, item.id, signal), [scope, item.id]),
  });

  const run = async (name: string, op: () => Write, done?: () => void): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    setError(null);
    try {
      const {result, stillCurrent} = await op();
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        done?.();
      } else {
        setError(result.problem?.fieldIssues?.[0]?.message ?? result.problem?.detail ?? 'That did not work.');
      }
      subs.refresh();
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = (): void => {
    if (title.trim() === '') {
      setError('Title is required.');
      return;
    }
    void run(
      'edit',
      () =>
        updateChecklistItem(scope, item.id, {
          ...(title.trim() !== item.title ? {title: title.trim()} : {}),
          ...(instructions !== (item.instructions ?? '') ? {instructions: instructions.trim() === '' ? null : instructions} : {}),
          ...(canConfigure && isRequired !== (item.isRequired !== false) ? {isRequired} : {}),
          ...(canConfigure && proofRequired !== (item.proofRequired === true) ? {proofRequired} : {}),
        }),
      () => setMode('none'),
    );
  };

  const addFile = async (): Promise<void> => {
    const id = assetId.trim();
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      setError('Enter the stored file id exactly.');
      return;
    }
    const r = await fetchFileAsset(scope, id, undefined);
    if (r == null) {
      return;
    }
    if (!r.ok) {
      setError('No file with this id is available to you in this workspace.');
      return;
    }
    const issue = validateUpload({name: r.data.originalFileName, mimeType: r.data.mimeType, sizeBytes: r.data.sizeBytes});
    if (issue != null) {
      setError(issue.message);
      return;
    }
    setFiles(f => [...f, {fileName: r.data.originalFileName, mimeType: r.data.mimeType, sizeBytes: r.data.sizeBytes, storageKey: r.data.storageKey, mediaType: mediaTypeFor(r.data.mimeType)}]);
    setAssetId('');
  };

  const submitProof = (): void => {
    if (comment.trim() === '' && files.length === 0) {
      setError('Add a comment or a file.');
      return;
    }
    void run(
      'proof',
      () =>
        submitChecklistProof(scope, item.id, {
          proofType: files.length > 0 ? (files[0]?.mediaType ?? 'FILE') : 'COMMENT',
          ...(comment.trim() !== '' ? {comment: comment.trim()} : {}),
          ...(files.length > 0 ? {attachments: files} : {}),
          submitForReview: item.approvalRequired === true,
        }),
      () => {
        setComment('');
        setFiles([]);
        setMode('none');
      },
    );
  };

  const review = (decision: 'APPROVE' | 'REQUEST_CHANGES'): void => {
    if (decision === 'REQUEST_CHANGES' && reviewNote.trim() === '') {
      setError('Say what needs to change.');
      return;
    }
    void run(
      decision,
      () => reviewChecklistItem(scope, item.id, {decision, ...(reviewNote.trim() !== '' ? (decision === 'REQUEST_CHANGES' ? {rejectionReason: reviewNote.trim()} : {comment: reviewNote.trim()}) : {})}),
      () => setReviewNote(''),
    );
  };

  const latest = (subs.data ?? [])[0];
  // Waiting for review: the item says SUBMITTED_FOR_REVIEW (or the newest submission is still SUBMITTED).
  const pendingReview = item.approvalStatus === 'SUBMITTED_FOR_REVIEW' || latest?.status === 'SUBMITTED';

  return (
    <View style={[styles.panel, {borderTopColor: tokens.hairline}]}>
      {item.instructions != null && item.instructions !== '' && mode !== 'edit' && (
        <Text variant="bodySm" color="secondary">
          {item.instructions}
        </Text>
      )}
      {item.proofPrompt != null && item.proofPrompt !== '' && (
        <Text variant="bodySm" color="muted">
          Proof: {item.proofPrompt}
        </Text>
      )}
      {item.rejectionReason != null && item.rejectionReason !== '' && (
        <Text variant="bodySm" color="warning">
          Changes requested: {item.rejectionReason}
        </Text>
      )}

      <View style={styles.actions}>
        {canEdit && <Button label="Edit" variant="ghost" size="sm" disabled={!online} onPress={() => setMode(m => (m === 'edit' ? 'none' : 'edit'))} />}
        {canProof && (item.proofRequired === true || item.approvalRequired === true) && (
          <Button label="Submit proof" variant="ghost" size="sm" disabled={!online || pendingReview} onPress={() => setMode(m => (m === 'proof' ? 'none' : 'proof'))} />
        )}
        {canEdit && <Button label="Duplicate" variant="ghost" size="sm" disabled={!online || busy != null} onPress={() => void run('dup', () => checklistItemAction(scope, item.id, 'duplicate'))} />}
        {canEdit && (
          <Button
            label={item.isArchived === true ? 'Restore' : 'Archive'}
            variant="ghost"
            size="sm"
            disabled={!online || busy != null}
            onPress={() => void run('arch', () => checklistItemAction(scope, item.id, item.isArchived === true ? 'restore' : 'archive'))}
          />
        )}
        {canEdit && (item.isRequired === false || canConfigure) && (
          <Button
            label="Delete"
            variant="ghost"
            size="sm"
            disabled={!online || busy != null}
            onPress={() => setConfirmDelete(true)}
          />
        )}
      </View>

      {mode === 'edit' && (
        <View style={styles.form}>
          <TextField value={title} onChangeText={setTitle} maxLength={255} accessibilityLabel="Item title" />
          <TextField
            value={instructions}
            onChangeText={setInstructions}
            maxLength={2000}
            multiline
            numberOfLines={3}
            placeholder="Instructions"
            accessibilityLabel="Instructions"
          />
          {canConfigure && (
            <>
              <View style={styles.switchRow}>
                <Text variant="bodySm" style={styles.flex}>
                  Required
                </Text>
                <Switch value={isRequired} onValueChange={setIsRequired} accessibilityLabel="Required" />
              </View>
              <View style={styles.switchRow}>
                <Text variant="bodySm" style={styles.flex}>
                  Needs proof
                </Text>
                <Switch value={proofRequired} onValueChange={setProofRequired} accessibilityLabel="Needs proof" />
              </View>
            </>
          )}
          <Button label="Save item" size="sm" loading={busy === 'edit'} disabled={!online || busy != null} onPress={saveEdit} />
        </View>
      )}

      {mode === 'proof' && (
        <View style={styles.form}>
          <TextField
            value={comment}
            onChangeText={setComment}
            multiline
            numberOfLines={3}
            maxLength={2000}
            placeholder="Comment"
            accessibilityLabel="Proof comment"
          />
          {canFiles && (
            <View style={styles.actions}>
              <View style={styles.flex}>
                <TextField
                  value={assetId}
                  onChangeText={setAssetId}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Stored file id (optional)"
                  accessibilityLabel="Stored file id"
                />
              </View>
              <Button label="Add file" variant="secondary" size="sm" onPress={() => void addFile()} />
            </View>
          )}
          {files.map((f, i) => (
            <Text key={i} variant="bodySm" color="secondary">
              {f.fileName} ({f.mimeType})
            </Text>
          ))}
          <Button label={item.approvalRequired === true ? 'Submit for review' : 'Submit proof'} size="sm" loading={busy === 'proof'} disabled={!online || busy != null} onPress={submitProof} />
        </View>
      )}

      {(subs.data ?? []).length > 0 && (
        <View style={styles.subs}>
          <Text variant="labelSm" color="secondary">
            Submissions
          </Text>
          {(subs.data ?? []).slice(0, 5).map(sub => {
            const st = proofStatusLabel(sub.status);
            return (
              <View key={sub.id} style={styles.subRow}>
                <Text variant="bodySm" style={styles.flex}>
                  v{sub.version} · {sub.submittedBy?.displayName ?? 'Member'}
                  {sub.comment != null && sub.comment !== '' ? ` · “${sub.comment}”` : ''}
                  {(sub.attachments ?? []).length > 0 ? ` · ${(sub.attachments ?? []).length} file(s)` : ''}
                  {sub.reviewNotes != null && sub.reviewNotes !== '' ? ` · reviewer: ${sub.reviewNotes}` : ''}
                </Text>
                <StatusTag label={st.label} semantic={st.tone} />
              </View>
            );
          })}
        </View>
      )}

      {canReview && pendingReview && (
        <View style={styles.form}>
          <TextField
            value={reviewNote}
            onChangeText={setReviewNote}
            maxLength={500}
            placeholder="Note (required to request changes)"
            accessibilityLabel="Review note"
          />
          <View style={styles.actions}>
            <Button label="Approve" size="sm" loading={busy === 'APPROVE'} disabled={!online || busy != null} onPress={() => review('APPROVE')} />
            <Button label="Request changes" size="sm" variant="secondary" loading={busy === 'REQUEST_CHANGES'} disabled={!online || busy != null} onPress={() => review('REQUEST_CHANGES')} />
          </View>
        </View>
      )}

      {error != null && (
        <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}

      <ConfirmActionSheet
        visible={confirmDelete}
        title="Delete this item?"
        summary={item.isRequired !== false ? 'Required items can only be deleted by people who configure checklists.' : 'This cannot be undone.'}
        confirmLabel="Delete"
        destructive
        busy={busy === 'del'}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void run('del', () => deleteChecklistItem(scope, item.id));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 8, gap: 6},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center'},
  form: {gap: spacing.xs},
  switchRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44},
  flex: {flex: 1},
  subs: {gap: 4},
  subRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
});
