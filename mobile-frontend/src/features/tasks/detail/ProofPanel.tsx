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

import React, {useCallback, useRef, useState} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, spacing, useTheme} from '../../../design/theme';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {getLocationAdapter, newClientEventId} from '../../../infrastructure/location/locationAdapter';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {fetchAttachments, uploadTaskAttachment} from '../api/collaboration';
import type {TaskAttachment} from '../api/collabSchemas';
import {fetchCompletionProofs, reviewCompletionProof, submitCompletionProof, type ProofAttachmentInput} from '../api/unit11';
import type {CompletionProof, EvidenceRulesView} from '../api/unit11Schemas';
import {checkProof, describeRequirement, mediaTypeFor, proofStatusLabel, type ProofRequirement} from '../collab/completionRules';
import {checkEvidenceDraft, emptyEvidenceDraft, evidencePayload, slotAttachments, slotCandidates, toggleSlotFile, type EvidenceDraft} from '../collab/evidenceDraft';
import {formatBytes, validateUpload} from '../collab/uploadRules';

import {ProofAiSummaryCard} from './ProofAiSummaryCard';

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  /** Present when the readiness answer asks for proof; absent when only reviewing. */
  requirement: ProofRequirement | null;
  /** The task's evidence rules v2 from readiness; null when the task has none. */
  evidenceRules?: EvidenceRulesView | null;
  onChanged: () => void;
}

/** Answers that mean the proof or task changed meanwhile: re-read instead of guessing. */
const STALE = ['PROOF_VERSION_CONFLICT', 'PROOF_ALREADY_REVIEWED', 'TASK_ALREADY_COMPLETED', 'COMPLETION_CYCLE_CHANGED', 'IDEMPOTENCY_KEY_REUSED'];

export function ProofPanel({scope, taskId, requirement, evidenceRules = null, onChanged}: Props): React.JSX.Element {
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
  const [evidence, setEvidence] = useState<EvidenceDraft>(emptyEvidenceDraft);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  // One key per submission: a retry after a dropped connection stores the proof once
  const submitKey = useRef<string | null>(null);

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

  const latest = (proofs.data ?? [])[0];

  const after = useCallback(() => {
    invalidateScoped(['task-proofs', taskId], scope);
    invalidateScoped(['task-detail', taskId], scope);
    proofs.refresh();
    onChanged();
  }, [scope, taskId, proofs, onChanged]);

  const inSlots = new Set(Object.values(evidence.slots).flat());
  const chosen: ProofAttachmentInput[] = (files.data ?? [])
    .filter(a => picked.includes(a.id) && !inSlots.has(a.id))
    .map(a => ({attachmentId: a.id, originalFileName: a.originalFileName, mimeType: a.mimeType, sizeBytes: a.sizeBytes, mediaType: mediaTypeFor(a.mimeType)}));

  const submit = async (): Promise<void> => {
    if (requirement == null || busy != null) {
      return;
    }
    const sub = {notes, externalUrl: link, attachments: chosen};
    const slotFiles = evidenceRules != null ? slotAttachments(evidence, files.data ?? []) : [];
    const evidenceBody = evidenceRules != null ? evidencePayload(evidenceRules, evidence) : undefined;
    // Structured evidence that meets the rules is proof on its own, as on the server
    const problem =
      (evidenceRules != null ? checkEvidenceDraft(evidenceRules, evidence, files.data ?? []) : null) ??
      (evidenceBody != null || slotFiles.length > 0 ? null : checkProof(requirement, sub));
    if (problem != null) {
      setError(problem);
      return;
    }
    setBusy('submit');
    setError(null);
    submitKey.current ??= newClientEventId();
    const attachments = [...chosen, ...slotFiles];
    try {
      const {result, stillCurrent} = await submitCompletionProof(scope, taskId, {
        ...(notes.trim() !== '' ? {notes: notes.trim()} : {}),
        ...(link.trim() !== '' ? {externalUrl: link.trim()} : {}),
        ...(attachments.length > 0 ? {attachments} : {}),
        ...(evidenceBody != null ? {evidence: evidenceBody} : {}),
        idempotencyKey: submitKey.current,
      });
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        submitKey.current = null;
        setNotes('');
        setLink('');
        setPicked([]);
        setEvidence(emptyEvidenceDraft());
        setLocationNote(null);
        after();
      } else {
        setError(result.problem.fieldIssues?.[0]?.message ?? result.problem.detail ?? 'The proof was not accepted.');
        if (STALE.includes(result.problem.code ?? '')) {
          submitKey.current = null;
          after();
        }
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
          // The proof on screen; a newer one answers PROOF_VERSION_CONFLICT and the re-read shows it
          ...(latest != null ? {proofId: latest.id} : {}),
          ...(reviewNote.trim() !== '' ? (decision === 'REJECT' ? {rejectionReason: reviewNote.trim()} : {comment: reviewNote.trim()}) : {}),
        });
        if (!stillCurrent) {
          return;
        }
        if (result.ok) {
          setReviewNote('');
        } else {
          // A competing review answers 404 PROOF_NOT_FOUND or 409; the re-read shows the real decision.
          setError(result.problem.detail ?? 'Review not saved. Please try again.');
        }
        after();
      } finally {
        setBusy(null);
      }
    })();
  };

  const captureLocation = async (): Promise<void> => {
    const adapter = getLocationAdapter();
    setBusy('location');
    setLocationNote(null);
    try {
      const c = await adapter.captureOnce(20_000);
      if (c.kind === 'reading') {
        setEvidence(d => ({...d, location: {latitude: c.latitude, longitude: c.longitude, accuracyMeters: c.accuracyMeters, capturedAt: c.capturedAt}}));
        setLocationNote(`Location captured (accuracy about ${Math.round(c.accuracyMeters)} m).`);
      } else if (c.kind === 'denied') {
        setLocationNote('Location permission is off for this app. Turn it on in Settings and try again.');
      } else if (c.kind === 'services_off') {
        setLocationNote('Location services are off on this device.');
      } else {
        setLocationNote(c.reason);
      }
    } finally {
      setBusy(null);
    }
  };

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
          <TextField
            value={notes}
            onChangeText={setNotes}
            placeholder="Note"
            multiline
            numberOfLines={3}
            maxLength={4000}
            accessibilityLabel="Proof note"
          />
          <TextField
            value={link}
            onChangeText={setLink}
            placeholder="https://… (optional link)"
            autoCapitalize="none"
            keyboardType="url"
            maxLength={1500}
            accessibilityLabel="Proof link"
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
                <View style={[styles.check, {borderColor: on ? tokens.brandFill : tokens.borderDefault, backgroundColor: on ? tokens.brandFill : 'transparent'}]}>
                  {on && <Icon name="check" color={tokens.textOnBrand} size={12} />}
                </View>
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
          {evidenceRules != null && (
            <EvidenceSection
              rules={evidenceRules}
              draft={evidence}
              onDraft={setEvidence}
              images={slotCandidates(files.data ?? [])}
              locationAvailable={getLocationAdapter().isAvailable()}
              locationBusy={busy === 'location'}
              locationNote={locationNote}
              onCaptureLocation={() => void captureLocation()}
              disabled={busy != null}
            />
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
          {canReview && reviewable && latest != null && <ProofAiSummaryCard scope={scope} taskId={taskId} proofId={latest.id} online={online} />}
          {canReview && reviewable && (
            <View style={styles.review}>
              <TextField
                value={reviewNote}
                onChangeText={setReviewNote}
                placeholder="Note to the person (required to reject)"
                maxLength={1500}
                multiline
                accessibilityLabel="Review note"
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

interface EvidenceSectionProps {
  rules: EvidenceRulesView;
  draft: EvidenceDraft;
  onDraft: (d: EvidenceDraft) => void;
  images: ReadonlyArray<{id: string; originalFileName: string}>;
  locationAvailable: boolean;
  locationBusy: boolean;
  locationNote: string | null;
  onCaptureLocation: () => void;
  disabled: boolean;
}

/** GPS, form answers and photo slots of evidence rules v2. Values stay on the device until Submit. */
function EvidenceSection({rules, draft, onDraft, images, locationAvailable, locationBusy, locationNote, onCaptureLocation, disabled}: EvidenceSectionProps): React.JSX.Element {
  const tokens = useTheme();
  const setAnswer = (key: string, value: string | boolean): void => onDraft({...draft, answers: {...draft.answers, [key]: value}});
  const Check = ({on, label, onPress}: {on: boolean; label: string; onPress: () => void}): React.JSX.Element => (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{checked: on}} accessibilityLabel={label} style={styles.fileRow}>
      <View style={[styles.check, {borderColor: on ? tokens.brandFill : tokens.borderDefault, backgroundColor: on ? tokens.brandFill : 'transparent'}]}>
        {on && <Icon name="check" color={tokens.textOnBrand} size={12} />}
      </View>
      <Text style={styles.flex} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
  return (
    <View style={styles.evidence}>
      <Text variant="labelSm" color="secondary">
        Required evidence
      </Text>
      {rules.location != null && (
        <View style={styles.evidenceItem}>
          <Text variant="bodySm">
            Your location{rules.location.required ? '' : ' (optional)'}
            {rules.location.geofenceRadiusMeters != null ? ` — must be within ${rules.location.geofenceRadiusMeters} m of the site` : ''}
          </Text>
          <Button
            label={draft.location != null ? 'Capture again' : 'Capture location'}
            variant="secondary"
            size="sm"
            loading={locationBusy}
            disabled={!locationAvailable || disabled}
            onPress={onCaptureLocation}
          />
          {!locationAvailable && (
            <Text variant="bodySm" color="muted">
              Location is not available in this build.
            </Text>
          )}
          {locationNote != null && (
            <Text variant="bodySm" color={draft.location != null ? 'secondary' : 'danger'} accessibilityLiveRegion="polite">
              {locationNote}
            </Text>
          )}
        </View>
      )}
      {rules.formFields.map(f => {
        const label = `${f.label}${f.required ? '' : ' (optional)'}`;
        if (f.type === 'boolean') {
          return <Check key={f.key} on={draft.answers[f.key] === true} label={label} onPress={() => setAnswer(f.key, draft.answers[f.key] !== true)} />;
        }
        if (f.type === 'select') {
          return (
            <View key={f.key} style={styles.evidenceItem}>
              <Text variant="bodySm">{label}</Text>
              <View style={styles.actions}>
                {(f.options ?? []).map(o => (
                  <Button key={o} label={o} size="sm" variant={draft.answers[f.key] === o ? 'primary' : 'ghost'} onPress={() => setAnswer(f.key, o)} />
                ))}
              </View>
            </View>
          );
        }
        return (
          <TextField
            key={f.key}
            value={typeof draft.answers[f.key] === 'string' ? (draft.answers[f.key] as string) : ''}
            onChangeText={v => setAnswer(f.key, v)}
            placeholder={f.type === 'date' ? `${label} (YYYY-MM-DD)` : label}
            keyboardType={f.type === 'number' ? 'decimal-pad' : 'default'}
            maxLength={2000}
            accessibilityLabel={f.label}
          />
        );
      })}
      {rules.photoSlots.map(slot => (
        <View key={slot.key} style={styles.evidenceItem}>
          <Text variant="bodySm">
            {slot.label}
            {slot.required ? ` — ${slot.minCount} photo${slot.minCount === 1 ? '' : 's'}` : ' (optional)'}
          </Text>
          {slot.liveCaptureOnly ? (
            <Text variant="bodySm" color="muted">
              Must be taken with the camera, which this app version cannot do yet. Use the web app for this proof.
            </Text>
          ) : images.length === 0 ? (
            <Text variant="bodySm" color="muted">
              No photos on this task yet. Add them in the Files tab.
            </Text>
          ) : (
            images.map(img => (
              <Check
                key={`${slot.key}-${img.id}`}
                on={(draft.slots[slot.key] ?? []).includes(img.id)}
                label={img.originalFileName}
                onPress={() => onDraft(toggleSlotFile(draft, slot.key, img.id))}
              />
            ))
          )}
        </View>
      ))}
      {rules.signature?.required === true && (
        <Text variant="bodySm" color="muted">
          {rules.signature.label} is signed on the web app; this app version has no signature pad yet.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  evidence: {gap: spacing.xs, marginTop: spacing.xs},
  evidenceItem: {gap: 4},
  wrap: {gap: spacing.sm},
  card: {padding: spacing.base, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, gap: spacing.xs},
  fileRow: {flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.sm},
  check: {width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center'},
  flex: {flex: 1},
  proof: {borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.xs, gap: 2},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  review: {gap: spacing.xs, marginTop: spacing.xs},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
});
