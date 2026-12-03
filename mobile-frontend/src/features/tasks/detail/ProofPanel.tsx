/**
 * Completion proof (repo unit 11).
 *
 * Worker: note / link / files. Files are the task's own attachments (pick
 * existing ones; that works without a device picker) or a new upload through
 * Part 1's adapter (fails closed until a picker is approved, DEC-132). Local
 * checks mirror the server's (completionRules.ts checkProof); the server
 * still decides.
 * Reviewer (task.approve): approve, request changes or reject (reason required)
 * on the latest submission. Prior submissions are listed with their own status;
 * "waiting for review" is never shown as accepted.
 * Online only. After every write the caller re-reads readiness.
 */

import React, {useCallback, useState} from 'react';
import {Alert, Pressable, StyleSheet, TextInput, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchAttachments, uploadTaskAttachment} from '../api/collaboration';
import type {TaskAttachment} from '../api/collabSchemas';
import {fetchCompletionProofs, reviewCompletionProof, submitCompletionProof, type ProofAttachmentInput} from '../api/unit11';
import type {CompletionProof} from '../api/unit11Schemas';
import {checkProof, describeRequirement, mediaTypeFor, proofStatusLabel, type ProofRequirement} from '../collab/completionRules';
import {formatBytes, validateUpload} from '../collab/uploadRules';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  /** Present when the readiness answer asks for proof; absent when only reviewing. */
  requirement: ProofRequirement | null;
  onChanged: () => void;
}

export function ProofPanel({scope, taskId, requirement, onChanged}: Props): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canSubmit = useCapability('tasks.proof.submit', scope) === 'allowed';
  const canReview = useCapability('tasks.approve', scope) === 'allowed';
  const [notes, setNotes] = useState('');
  const [link, setLink] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const proofs = useScopedQuery<CompletionProof[]>({
    scope,
    key: ['task-proofs', taskId],
    enabled: true,
    load: useCallback((signal: AbortSignal) => fetchCompletionProofs(scope, taskId, signal), [scope, taskId]),
  });
  const files = useScopedQuery<TaskAttachment[]>({
    scope,
    key: ['task-attachments', taskId],
    enabled: requirement != null && canSubmit,
    load: useCallback((signal: AbortSignal) => fetchAttachments(scope, taskId, signal), [scope, taskId]),
  });

  const after = useCallback(() => {
    invalidateScoped(['task-proofs', taskId], scope);
    invalidateScoped(['task-detail', taskId], scope);
    proofs.refresh();
    onChanged();
  }, [scope, taskId, proofs, onChanged]);

  const chosen: ProofAttachmentInput[] = (files.data ?? [])
    .filter(a => picked.includes(a.id))
    .map(a => ({attachmentId: a.id, originalFileName: a.originalFileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, mediaType: mediaTypeFor(a.mimeType)}));

  const submit = async (): Promise<void> => {
    if (requirement == null || busy != null) {
      return;
    }
    const sub = {notes, externalUrl: link, attachments: chosen};
    const problem = checkProof(requirement, sub);
    if (problem != null) {
      setError(problem);
      return;
    }
    setBusy('submit');
    setError(null);
    try {
      const {result, stillCurrent} = await submitCompletionProof(scope, taskId, {
        ...(notes.trim() !== '' ? {notes: notes.trim()} : {}),
        ...(link.trim() !== '' ? {externalUrl: link.trim()} : {}),
        ...(chosen.length > 0 ? {attachments: chosen} : {}),
      });
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setNotes('');
        setLink('');
        setPicked([]);
        after();
      } else {
        setError(result.problem.fieldIssues?.[0]?.message ?? result.problem.detail ?? 'The proof was not accepted.');
      }
    } finally {
      setBusy(null);
    }
  };

  const upload = async (): Promise<void> => {
    try {
      const file = await getFilePicker().pickFile();
      if (file == null) {
        return;
      }
      const issue = validateUpload(file);
      if (issue != null) {
        setError(issue.message);
        return;
      }
      setBusy('upload');
      const {result, stillCurrent} = await uploadTaskAttachment(scope, taskId, {uri: file.uri, name: file.name, mimeType: file.mimeType}, new AbortController().signal);
      if (stillCurrent && result.ok) {
        invalidateScoped(['task-attachments', taskId], scope);
        files.refresh();
        setPicked(p => [...p, result.data.id]);
      } else if (stillCurrent && !result.ok) {
        setError(result.problem.detail ?? 'The upload failed.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^[A-Z_]+: /, '') : 'Could not open the file picker.');
    } finally {
      setBusy(null);
    }
  };

  const review = (decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT'): void => {
    if (decision === 'REJECT' && reviewNote.trim() === '') {
      setError('Give a reason to reject the proof.');
      return;
    }
    void (async () => {
      setBusy(decision);
      setError(null);
      try {
        const {result, stillCurrent} = await reviewCompletionProof(scope, taskId, {
          decision,
          ...(reviewNote.trim() !== '' ? (decision === 'REJECT' ? {rejectionReason: reviewNote.trim()} : {comment: reviewNote.trim()}) : {}),
        });
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          setReviewNote('');
        } else {
          // A competing review answers 404 PROOF_NOT_FOUND or 409; the re-read shows the real decision.
          Alert.alert('Review not saved', result.problem.detail ?? 'Try again.');
        }
        after();
      } finally {
        setBusy(null);
      }
    })();
  };

  const latest = (proofs.data ?? [])[0];
  const reviewable = latest != null && (latest.status === 'SUBMITTED' || latest.status === 'PENDING_REVIEW');

  return (
    <View style={styles.wrap}>
      {requirement != null && canSubmit && (
        <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <Text variant="labelSm">Submit proof</Text>
          <Text variant="bodySm" color="secondary">
            {describeRequirement(requirement)}
          </Text>
          {requirement.prompt !== '' && (
            <Text variant="bodySm" color="muted">
              {requirement.prompt}
            </Text>
          )}
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="Note"
            placeholderTextColor={tokens.textDisabled}
            multiline
            maxLength={4000}
            accessibilityLabel="Proof note"
            style={[styles.input, styles.multi, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
          />
          <TextInput
            value={link}
            onChangeText={setLink}
            placeholder="https://… (optional link)"
            placeholderTextColor={tokens.textDisabled}
            autoCapitalize="none"
            keyboardType="url"
            maxLength={1500}
            accessibilityLabel="Proof link"
            style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
          />
          <Text variant="labelSm" color="secondary">
            Files on this task
          </Text>
          {(files.data ?? []).length === 0 && (
            <Text variant="bodySm" color="muted">
              No files yet. Add one in the Files tab or below.
            </Text>
          )}
          {(files.data ?? []).map(a => {
            const on = picked.includes(a.id);
            return (
              <Pressable
                key={a.id}
                onPress={() => setPicked(p => (on ? p.filter(x => x !== a.id) : [...p, a.id]))}
                accessibilityRole="checkbox"
                accessibilityState={{checked: on}}
                accessibilityLabel={`${a.originalFileName}, ${formatBytes(a.sizeBytes)}`}
                style={styles.fileRow}
              >
                <View style={[styles.check, {borderColor: on ? tokens.brandPrimary : tokens.borderDefault, backgroundColor: on ? tokens.brandPrimary : 'transparent'}]} />
                <Text style={styles.flex} numberOfLines={1}>
                  {a.originalFileName}
                </Text>
                <Text variant="bodySm" color="muted">
                  {formatBytes(a.sizeBytes)}
                </Text>
              </Pressable>
            );
          })}
          <Button
            label="Upload a new file"
            variant="ghost"
            size="sm"
            disabled={!online || !getFilePicker().isAvailable() || busy != null}
            loading={busy === 'upload'}
            onPress={() => void upload()}
          />
          {!getFilePicker().isAvailable() && (
            <Text variant="bodySm" color="muted">
              Uploading from this device is not available in this build; a note or link, or a file already on the task, still works.
            </Text>
          )}
          {error != null && (
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          )}
          <Button label="Submit proof" loading={busy === 'submit'} disabled={!online || busy != null} onPress={() => void submit()} />
          {!online && (
            <Text variant="bodySm" color="muted">
              Proof needs a connection.
            </Text>
          )}
        </View>
      )}

      {(proofs.data ?? []).length > 0 && (
        <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]}>
          <Text variant="labelSm">Submitted proof</Text>
          {(proofs.data ?? []).map(p => {
            const st = proofStatusLabel(p.status);
            return (
              <View key={p.id} style={[styles.proof, {borderTopColor: tokens.hairline}]}>
                <View style={styles.row}>
                  <Text variant="bodySm" style={styles.flex}>
                    Version {p.version} · {p.submittedBy?.displayName ?? 'Member'} · {new Date(p.submittedAt).toLocaleString()}
                  </Text>
                  <StatusTag label={st.label} semantic={st.tone} />
                </View>
                {p.notes != null && p.notes !== '' && <Text>{p.notes}</Text>}
                {p.externalUrl != null && p.externalUrl !== '' && (
                  <Text variant="bodySm" color="brand" selectable>
                    {p.externalUrl}
                  </Text>
                )}
                {(p.attachments ?? []).map((a, i) => (
                  <Text key={`${p.id}-${i}`} variant="bodySm" color="secondary">
                    File: {a.originalFileName ?? a.fileName ?? 'attachment'} ({a.mimeType})
                  </Text>
                ))}
                {(p.reviewComment != null || p.rejectionReason != null) && (
                  <Text variant="bodySm" color="secondary">
                    Reviewer: {p.rejectionReason ?? p.reviewComment}
                  </Text>
                )}
              </View>
            );
          })}
          {canReview && reviewable && (
            <View style={styles.review}>
              <TextInput
                value={reviewNote}
                onChangeText={setReviewNote}
                placeholder="Note to the person (required to reject)"
                placeholderTextColor={tokens.textDisabled}
                maxLength={1500}
                multiline
                accessibilityLabel="Review note"
                style={[styles.input, {borderColor: tokens.borderDefault, color: tokens.textPrimary, fontFamily: fontFamilies.sansRegular}]}
              />
              <View style={styles.actions}>
                <Button label="Accept" size="sm" loading={busy === 'APPROVE'} disabled={!online || busy != null} onPress={() => review('APPROVE')} />
                <Button label="Request changes" size="sm" variant="secondary" loading={busy === 'REQUEST_CHANGES'} disabled={!online || busy != null} onPress={() => review('REQUEST_CHANGES')} />
                <Button label="Reject" size="sm" variant="destructive" loading={busy === 'REJECT'} disabled={!online || busy != null} onPress={() => review('REJECT')} />
              </View>
              {requirement == null && error != null && (
                <Text variant="bodySm" color="danger">
                  {error}
                </Text>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: 0.5, gap: spacing.xs},
  input: {minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.sm, fontSize: 15},
  multi: {minHeight: 72, paddingTop: spacing.sm, textAlignVertical: 'top'},
  fileRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.sm},
  check: {width: 20, height: 20, borderRadius: 4, borderWidth: 1.5},
  flex: {flex: 1},
  proof: {borderTopWidth: 0.5, paddingTop: spacing.xs, gap: 2},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  review: {gap: spacing.xs, marginTop: spacing.xs},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
