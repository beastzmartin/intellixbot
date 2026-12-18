'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Download,
  FileText,
  History,
  Link2,
  Loader2,
  Paperclip,
  ShieldCheck,
  Trash2,
  Video,
  XCircle,
} from 'lucide-react';
import { NativeModalDialog } from './NativeModalDialog';
import { UploadedVoiceAttachment, VoiceNoteRecorder } from './VoiceNoteRecorder';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { ProofAiSummarySection } from '@/components/approvals/ProofAiSummarySection';
import { EvidenceCapture } from './EvidenceCapture';
import {
  SAFE_PREVIEW_IMAGE_MIME_TYPES,
  formatFileUploadError,
  validateClientFileForUpload,
} from '@/lib/files/uploadValidation';
import {
  emptyEvidenceDraft,
  missingEvidence,
  distanceMeters,
  readRules,
  toEvidencePayload,
  type EvidenceDraft,
} from '@/lib/tasks/evidence-rules';

interface TaskProofModalProps {
  open: boolean;
  onClose: () => void;
  task: TaskItem | null;
  canReviewProof?: boolean;
  onSubmittedOrReviewed?: (result?: any) => void;
}

interface PendingProofAttachment {
  attachmentId?: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey?: string;
  mediaType?: string;
  slot?: string;
  captureSource?: string;
  capturedAt?: string;
  localPreviewUrl?: string;
  uploading?: boolean;
  progress?: number;
  error?: string;
  _rawFile?: File;
}

function classifyMediaType(mimeType: string): 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT' {
  const m = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (SAFE_PREVIEW_IMAGE_MIME_TYPES.has(m)) return 'IMAGE';
  if (m.startsWith('video/')) return 'VIDEO';
  if (m.startsWith('audio/')) return 'AUDIO';
  return 'DOCUMENT';
}

function AuthorizedAttachmentPreview({
  attachment,
}: {
  attachment: { attachmentId?: string; id?: string; originalFileName: string; mimeType: string };
}) {
  const attId = attachment.attachmentId || attachment.id;
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!attId) return;
    let active = true;
    let createdUrl: string | null = null;
    const kind = classifyMediaType(attachment.mimeType || '');
    if (kind === 'IMAGE' || kind === 'VIDEO' || kind === 'AUDIO') {
      setLoading(true);
      tasksApi
        .downloadTaskAttachmentBlob(attId, true)
        .then(({ blob }) => {
          if (!active) return;
          createdUrl = URL.createObjectURL(blob);
          setBlobUrl(createdUrl);
        })
        .catch(() => {
          // Leave download button available on failure
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attId, attachment.mimeType]);

  const handleDownload = async () => {
    if (!attId) return;
    const { blob } = await tasksApi.downloadTaskAttachmentBlob(attId, false);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = attachment.originalFileName || 'proof-attachment';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const kind = classifyMediaType(attachment.mimeType || '');

  return (
    <div className="rounded-lg border border-border bg-surface p-2 text-[11px] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-foreground">{attachment.originalFileName}</span>
        {attId ? (
          <button
            type="button"
            onClick={() => void handleDownload()}
            aria-label={`Download ${attachment.originalFileName}`}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-primary hover:bg-primary/10"
          >
            <Download className="h-3 w-3" aria-hidden="true" />
            Download
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="flex items-center gap-1.5 text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          Loading preview...
        </div>
      ) : blobUrl && kind === 'IMAGE' ? (
        <img
          src={blobUrl}
          alt={`Completion proof attachment: ${attachment.originalFileName}`}
          className="max-h-40 w-full rounded object-cover border border-border"
        />
      ) : blobUrl && kind === 'VIDEO' ? (
        <video controls src={blobUrl} className="max-h-48 w-full rounded border border-border" />
      ) : blobUrl && kind === 'AUDIO' ? (
        <audio controls src={blobUrl} className="h-8 w-full" />
      ) : null}
    </div>
  );
}

/**
 * Guided Completion Proof submission, resubmission, history, and supervisor review modal.
 * Supports PHOTO, VIDEO, FILE/DOCUMENT, VOICE_NOTE, LINK, and COMMENT with real multipart
 * attachment uploads and server policy enforcement (`ANY_ONE` vs `ALL_SELECTED`).
 */
export function TaskProofModal({
  open,
  onClose,
  task,
  canReviewProof = false,
  onSubmittedOrReviewed,
}: TaskProofModalProps) {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const baseId = useId();
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [notes, setNotes] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingProofAttachment[]>([]);
  const [proofHistory, setProofHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const evidenceRules = useMemo(() => readRules((task as any)?.completionEvidenceRules), [task]);
  const [evidence, setEvidence] = useState<EvidenceDraft>(emptyEvidenceDraft);
  const [evidenceBusy, setEvidenceBusy] = useState(false);

  const requiredTypes = useMemo(() => {
    const rawList = (task as any)?.completionProofTypes;
    if (Array.isArray(rawList) && rawList.length > 0) return rawList.map(String);
    if (typeof rawList === 'string') {
      try {
        const parsed = JSON.parse(rawList);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(String);
      } catch {
        // ignore parse fallback
      }
    }
    if (task?.completionProofType && task.completionProofType !== 'NO_PROOF') {
      return [task.completionProofType];
    }
    return ['COMMENT'];
  }, [task]);

  const proofMode = ((task as any)?.completionProofMode || 'ANY_ONE').toUpperCase();
  const minAttachments = Math.max(0, Number((task as any)?.completionProofMinAttachments || 0));
  const proofStatus = task?.completionProofStatus || proofHistory[0]?.status || 'NOT_SUBMITTED';

  useEffect(() => {
    if (!open || !task?.id) return;
    setErrorMessage(null);
    setReviewNote('');
    setNotes('');
    setExternalUrl('');
    setEvidence(emptyEvidenceDraft());
    setPendingAttachments((prev) => {
      prev.forEach((p) => {
        if (p.localPreviewUrl) URL.revokeObjectURL(p.localPreviewUrl);
      });
      return [];
    });
    setLoadingHistory(true);
    tasksApi
      .listCompletionProofs(task.id)
      .then((rows) => {
        setProofHistory(Array.isArray(rows) ? rows : []);
      })
      .catch(() => setProofHistory([]))
      .finally(() => setLoadingHistory(false));
  }, [open, task?.id]);

  // Revoke any object URLs on unmount
  useEffect(() => {
    return () => {
      pendingAttachments.forEach((p) => {
        if (p.localPreviewUrl) URL.revokeObjectURL(p.localPreviewUrl);
      });
    };
  }, [pendingAttachments]);

  const uploadSingleProofFile = async (file: File, tempKey?: string) => {
    if (!task?.id) return;
    const validation = validateClientFileForUpload(file);
    if (!validation.valid) {
      setErrorMessage(validation.message || 'Invalid proof file.');
      return;
    }
    const localUrl =
      SAFE_PREVIEW_IMAGE_MIME_TYPES.has(file.type.split(';')[0].trim().toLowerCase()) ||
      file.type.startsWith('video/') ||
      file.type.startsWith('audio/')
        ? URL.createObjectURL(file)
        : undefined;
    const entryKey = tempKey || `${file.name}-${Date.now()}-${Math.random()}`;
    setPendingAttachments((prev) => {
      const exists = prev.some((p) => p.storageKey === entryKey);
      if (exists) {
        return prev.map((p) =>
          p.storageKey === entryKey
            ? { ...p, uploading: true, progress: 0, error: undefined }
            : p,
        );
      }
      return [
        ...prev,
        {
          originalFileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          mediaType: classifyMediaType(file.type || ''),
          localPreviewUrl: localUrl,
          uploading: true,
          progress: 0,
          storageKey: entryKey,
          _rawFile: file,
        },
      ];
    });

    try {
      const uploaded = await tasksApi.uploadTaskAttachment(task.id, file, {
        fileName: file.name,
        onProgress: (pct) => {
          setPendingAttachments((prev) =>
            prev.map((p) => (p.storageKey === entryKey ? { ...p, progress: pct } : p)),
          );
        },
      });
      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.storageKey === entryKey
            ? {
                ...p,
                attachmentId: uploaded.id,
                storageKey: uploaded.storageKey,
                uploading: false,
                progress: 100,
                error: undefined,
                _rawFile: undefined,
              }
            : p,
        ),
      );
    } catch (err: any) {
      setPendingAttachments((prev) =>
        prev.map((p) =>
          p.storageKey === entryKey
            ? { ...p, uploading: false, error: formatFileUploadError(err, 'Upload failed') }
            : p,
        ),
      );
    }
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || !task?.id) return;
    setErrorMessage(null);
    for (const file of Array.from(files)) {
      await uploadSingleProofFile(file);
    }
  };

  const handleVoiceCaptured = (voice: UploadedVoiceAttachment) => {
    setPendingAttachments((prev) => [
      ...prev.filter((p) => p.mediaType !== 'AUDIO' || p.attachmentId !== voice.attachmentId),
      {
        attachmentId: voice.attachmentId,
        originalFileName: voice.originalFileName,
        mimeType: voice.mimeType,
        sizeBytes: voice.sizeBytes,
        storageKey: voice.storageKey,
        mediaType: 'AUDIO',
        localPreviewUrl: voice.previewUrl,
        uploading: false,
        progress: 100,
      },
    ]);
  };

  const uploadedReadyAttachments: PendingProofAttachment[] = [
    ...pendingAttachments.filter((a) => !a.uploading && !a.error),
    ...evidence.slotAttachments.map((a) => ({
      attachmentId: a.attachmentId,
      originalFileName: a.originalFileName,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      storageKey: a.storageKey,
      mediaType: 'IMAGE',
      slot: a.slot,
      captureSource: a.captureSource,
      capturedAt: a.capturedAt,
    })),
  ];
  const anyUploading = pendingAttachments.some((a) => a.uploading) || evidenceBusy;
  const evidenceMissing = evidenceRules ? missingEvidence(evidenceRules, evidence) : [];

  const missingRequirements = useMemo(() => {
    const hasPhoto = uploadedReadyAttachments.some((a) => a.mediaType === 'IMAGE');
    const hasVideo = uploadedReadyAttachments.some((a) => a.mediaType === 'VIDEO');
    const hasAudio = uploadedReadyAttachments.some((a) => a.mediaType === 'AUDIO');
    const hasDoc = uploadedReadyAttachments.length > 0;
    const hasLink = Boolean(externalUrl.trim());
    const hasComment = Boolean(notes.trim());

    const satisfied = (t: string) => {
      const k = t.toUpperCase();
      if (k === 'PHOTO') return hasPhoto;
      if (k === 'VIDEO') return hasVideo;
      if (k === 'VOICE_NOTE' || k === 'AUDIO') return hasAudio;
      if (k === 'FILE' || k === 'DOCUMENT' || k === 'ATTACHMENT') return hasDoc;
      if (k === 'LINK' || k === 'URL') return hasLink;
      if (k === 'COMMENT' || k === 'TEXT') return hasComment;
      if (k === 'NO_PROOF') return true;
      return hasDoc || hasComment || hasLink;
    };

    if (proofMode === 'ALL_SELECTED') {
      return requiredTypes.filter((t) => !satisfied(t));
    }
    const okAny = requiredTypes.some((t) => satisfied(t));
    return okAny ? [] : requiredTypes;
  }, [requiredTypes, proofMode, uploadedReadyAttachments, externalUrl, notes]);

  // One key per submission attempt: a retried or double-clicked submit stores the proof once
  const submitKeyRef = useRef<string | null>(null);
  const reloadHistory = (taskId: string) =>
    tasksApi
      .listCompletionProofs(taskId)
      .then((rows) => setProofHistory(Array.isArray(rows) ? rows : []))
      .catch(() => undefined);
  // Someone else changed the proof or the task meanwhile: show the current state instead of a stale one
  const STALE = ['PROOF_VERSION_CONFLICT', 'PROOF_ALREADY_REVIEWED', 'TASK_ALREADY_COMPLETED', 'COMPLETION_CYCLE_CHANGED'];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task?.id || submitting) return;
    if (anyUploading) {
      setErrorMessage('Wait for all media uploads to finish before submitting proof.');
      return;
    }
    if (minAttachments > 0 && uploadedReadyAttachments.length < minAttachments) {
      setErrorMessage(`Upload at least ${minAttachments} attachment(s) to satisfy this task policy.`);
      return;
    }
    if (evidenceMissing.length > 0) {
      setErrorMessage(`Still needed: ${evidenceMissing.join('; ')}.`);
      return;
    }
    if (missingRequirements.length > 0 && proofMode === 'ALL_SELECTED') {
      setErrorMessage(`Missing required proof types: ${missingRequirements.join(', ')}`);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    if (!submitKeyRef.current) {
      submitKeyRef.current =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    try {
      const res = await tasksApi.submitCompletionProof(task.id, {
        idempotencyKey: submitKeyRef.current,
        proofType: requiredTypes.length === 1 ? requiredTypes[0] : 'MULTI',
        notes: notes.trim() || undefined,
        externalUrl: externalUrl.trim() || undefined,
        attachments: uploadedReadyAttachments.map((a) => ({
          attachmentId: a.attachmentId,
          originalFileName: a.originalFileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          storageKey: a.storageKey,
          mediaType: a.mediaType,
          ...(a.slot ? { slot: a.slot, captureSource: a.captureSource, capturedAt: a.capturedAt } : {}),
        })),
        evidence: toEvidencePayload(evidence),
      });
      submitKeyRef.current = null;
      setProofHistory((prev) => [res, ...prev.filter((p) => p.id !== res?.id)]);
      onSubmittedOrReviewed?.(res);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to submit completion proof.');
      if (STALE.includes(err?.code)) {
        submitKeyRef.current = null;
        void reloadHistory(task.id);
        onSubmittedOrReviewed?.(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewDecision = async (decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT') => {
    if (!task?.id || reviewing) return;
    if (decision !== 'APPROVE' && !reviewNote.trim()) {
      setErrorMessage('Provide a clear reason when requesting changes or rejecting proof.');
      return;
    }
    setReviewing(true);
    setErrorMessage(null);
    try {
      const res = await tasksApi.reviewCompletionProof(task.id, {
        decision,
        // The proof on screen: a newer one on the server answers PROOF_VERSION_CONFLICT
        proofId: proofHistory[0]?.id,
        comment: reviewNote.trim() || undefined,
        rejectionReason: decision !== 'APPROVE' ? reviewNote.trim() : undefined,
      });
      setProofHistory((prev) => prev.map((p, idx) => (idx === 0 ? res : p)));
      setReviewNote('');
      onSubmittedOrReviewed?.(res);
      if (decision === 'APPROVE') {
        onClose();
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to record proof review decision.');
      if (STALE.includes(err?.code)) {
        void reloadHistory(task.id);
        onSubmittedOrReviewed?.(null);
      }
    } finally {
      setReviewing(false);
    }
  };

  const latestProof = proofHistory[0];
  const needsResubmit = proofStatus === 'REJECTED' || proofStatus === 'CHANGES_REQUESTED';

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      title={
        <span className="inline-flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" aria-hidden="true" />
          Completion Proof
        </span>
      }
      description={
        task
          ? `Submit or review completion evidence for "${task.title}"`
          : 'Provide required evidence before completion.'
      }
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={`${baseId}-form`}
            disabled={submitting || anyUploading}
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {needsResubmit ? 'Resubmit Proof' : 'Submit Proof'}
          </Button>
        </>
      }
    >
      {/* Policy Banner */}
      <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-foreground">
              Mode: {proofMode === 'ALL_SELECTED' ? 'All Selected Types Required' : 'Any One Required'}
            </span>
            {requiredTypes.map((rt) => (
              <Badge key={rt} variant="outline">
                {rt.replace(/_/g, ' ')}
              </Badge>
            ))}
          </div>
          <Badge
            variant={
              proofStatus === 'APPROVED' || proofStatus === 'SUBMITTED'
                ? 'success'
                : needsResubmit
                  ? 'destructive'
                  : 'secondary'
            }
          >
            {proofStatus.replace(/_/g, ' ')}
          </Badge>
        </div>
        {minAttachments > 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Minimum required files: {uploadedReadyAttachments.length} / {minAttachments} uploaded
          </p>
        ) : null}
        {task?.completionProofPrompt ? (
          <p className="rounded-lg bg-surface px-2.5 py-1.5 text-[11px] text-foreground border border-border">
            Prompt: {task.completionProofPrompt}
          </p>
        ) : null}
      </div>

      {/* Previous Rejection / Changes Requested Notice */}
      {needsResubmit ? (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs space-y-1"
        >
          <div className="flex items-center gap-1.5 font-semibold text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {proofStatus === 'REJECTED'
              ? 'Previous proof was rejected'
              : 'Reviewer requested changes to proof'}
          </div>
          <p className="text-foreground">
            {latestProof?.rejectionReason ||
              latestProof?.reviewComment ||
              (task as any)?.completionProofReviewComment ||
              'Upload updated evidence and resubmit.'}
          </p>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <form id={`${baseId}-form`} onSubmit={handleSubmit} className="space-y-4">
        {evidenceRules && task?.id ? (
          <EvidenceCapture
            taskId={task.id}
            rules={evidenceRules}
            value={evidence}
            onChange={setEvidence}
            onBusyChange={setEvidenceBusy}
          />
        ) : null}
        {evidenceRules?.requireApproval ? (
          <p className="text-[11px] text-muted-foreground">A supervisor must approve this evidence before the task can be completed.</p>
        ) : null}
        {/* Quick Media Upload Buttons */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-foreground">
            Upload Media &amp; Supporting Documents
          </span>
          <div className="flex flex-wrap gap-2">
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              className="hidden"
              onChange={(e) => {
                void uploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => photoInputRef.current?.click()}
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              Photo / Camera
            </Button>

            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void uploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => videoInputRef.current?.click()}
            >
              <Video className="h-3.5 w-3.5" aria-hidden="true" />
              Video Proof
            </Button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => {
                void uploadFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
              Upload File / PDF
            </Button>
          </div>
        </div>

        {/* Voice Note Recorder */}
        <VoiceNoteRecorder
          taskId={task?.id}
          uploadOnStop={true}
          onCaptured={handleVoiceCaptured}
        />

        {/* Staged Uploaded Attachments */}
        {pendingAttachments.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-foreground">
              Attached Evidence ({uploadedReadyAttachments.length})
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {pendingAttachments.map((att, index) => (
                <div
                  key={att.attachmentId || att.storageKey || index}
                  className="rounded-lg border border-border bg-background/70 p-2 text-[11px] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground">{att.originalFileName}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (att.localPreviewUrl) URL.revokeObjectURL(att.localPreviewUrl);
                        setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
                      }}
                      aria-label={`Remove ${att.originalFileName}`}
                      className="inline-flex h-6 w-6 min-h-6 min-w-6 items-center justify-center rounded text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {att.uploading ? (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-primary transition-all"
                        style={{ width: `${att.progress || 0}%` }}
                      />
                    </div>
                  ) : att.error ? (
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-destructive">{att.error}</p>
                      {att._rawFile && (
                        <button
                          type="button"
                          onClick={() => void uploadSingleProofFile(att._rawFile!, att.storageKey)}
                          className="shrink-0 text-primary hover:underline font-medium"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  ) : att.localPreviewUrl && att.mediaType === 'IMAGE' ? (
                    <img
                      src={att.localPreviewUrl}
                      alt={`Uploaded photo ${att.originalFileName}`}
                      className="max-h-32 w-full rounded object-cover border border-border"
                    />
                  ) : att.localPreviewUrl && att.mediaType === 'VIDEO' ? (
                    <video
                      controls
                      src={att.localPreviewUrl}
                      className="max-h-36 w-full rounded border border-border"
                    />
                  ) : att.localPreviewUrl && att.mediaType === 'AUDIO' ? (
                    <audio controls src={att.localPreviewUrl} className="h-8 w-full" />
                  ) : (
                    <span className="inline-flex items-center gap-1 text-success">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Uploaded ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* External Reference Link */}
        <div>
          <label htmlFor={`${baseId}-url`} className="mb-1 flex items-center gap-1.5 text-xs font-medium">
            <Link2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            External Proof Link (URL)
          </label>
          <input
            id={`${baseId}-url`}
            type="url"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="https://..."
            className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs text-foreground"
          />
        </div>

        {/* Notes / Summary */}
        <div>
          <label htmlFor={`${baseId}-notes`} className="mb-1 block text-xs font-medium">
            Completion Summary / Proof Notes
          </label>
          <textarea
            id={`${baseId}-notes`}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe work completed, serial numbers verified, or context for the reviewer..."
            className="w-full rounded-lg border border-input-border bg-input p-2.5 text-xs text-foreground"
          />
        </div>
      </form>

      {/* Supervisor Proof Review Controls */}
      {canReviewProof && proofHistory.length > 0 ? (
        <div className="rounded-xl border border-primary/30 bg-surface p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Supervisor Proof Review
          </div>
          {hasPermission('ai.use') && (task?.workspaceId || activeWorkspaceId) && task?.id && (
            <ProofAiSummarySection
              workspaceId={task.workspaceId || activeWorkspaceId!}
              taskId={task.id}
              proofId={latestProof?.id}
            />
          )}
          <div>
            <label htmlFor={`${baseId}-review-comment`} className="mb-1 block text-xs font-medium">
              Review Comment / Rejection Reason
            </label>
            <input
              id={`${baseId}-review-comment`}
              type="text"
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Required when requesting changes or rejecting..."
              className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={reviewing}
              onClick={() => void handleReviewDecision('APPROVE')}
            >
              Approve Proof
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={reviewing}
              onClick={() => void handleReviewDecision('REQUEST_CHANGES')}
            >
              Request Changes
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={reviewing}
              onClick={() => void handleReviewDecision('REJECT')}
            >
              Reject Proof
            </Button>
          </div>
        </div>
      ) : null}

      {/* Submission History with Authorized Attachment Previews */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <History className="h-3.5 w-3.5" aria-hidden="true" />
          Submission History ({loadingHistory ? '...' : proofHistory.length})
        </div>
        {proofHistory.length > 0 ? (
          <div className="space-y-2 max-h-56 overflow-y-auto">
            {proofHistory.map((item) => {
              const atts = (() => {
                if (Array.isArray(item.attachments)) return item.attachments;
                if (typeof item.attachments === 'string') {
                  try {
                    return JSON.parse(item.attachments);
                  } catch {
                    return [];
                  }
                }
                return [];
              })();
              const parsedPayload = (() => {
                if (item.payload && typeof item.payload === 'object') return item.payload;
                if (typeof item.payload === 'string') {
                  try {
                    return JSON.parse(item.payload);
                  } catch {
                    return {};
                  }
                }
                return {};
              })();

              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-border bg-muted/15 p-3 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Submission #{item.version || 1}
                    </span>
                    <Badge
                      variant={
                        item.status === 'APPROVED' || item.status === 'SUBMITTED'
                          ? 'success'
                          : item.status === 'REJECTED' || item.status === 'CHANGES_REQUESTED'
                            ? 'destructive'
                            : 'secondary'
                      }
                    >
                      {item.status}
                    </Badge>
                  </div>
                  {item.notes || parsedPayload.notes ? (
                    <p className="text-foreground">{item.notes || parsedPayload.notes}</p>
                  ) : null}
                  {item.externalUrl || parsedPayload.externalUrl ? (
                    <a
                      href={item.externalUrl || parsedPayload.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-primary underline break-all"
                    >
                      <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      {item.externalUrl || parsedPayload.externalUrl}
                    </a>
                  ) : null}
                  {item.rejectionReason || item.reviewComment ? (
                    <p className="rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                      Review: {item.rejectionReason || item.reviewComment}
                    </p>
                  ) : null}
                  {item.evidence ? <EvidenceSummary evidence={item.evidence} rules={evidenceRules} /> : null}
                  {Array.isArray(atts) && atts.length > 0 ? (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {atts.map((att: any, idx: number) => (
                        <AuthorizedAttachmentPreview key={att.attachmentId || idx} attachment={att} />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">No proof submitted on this task yet.</p>
        )}
      </div>
    </NativeModalDialog>
  );
}

function EvidenceSummary({ evidence, rules }: { evidence: any; rules: ReturnType<typeof readRules> }) {
  const loc = evidence?.location;
  const g = rules?.location?.geofence;
  const values = evidence?.formValues && typeof evidence.formValues === 'object' ? evidence.formValues : null;
  const labelOf = (k: string) => rules?.formFields.find((f) => f.key === k)?.label || k;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
      {loc ? (
        <>
          <dt className="text-muted-foreground">Location</dt>
          <dd>
            {loc.provided
              ? 'Captured (details visible to reviewers)'
              : `${Number(loc.latitude).toFixed(5)}, ${Number(loc.longitude).toFixed(5)} ±${loc.accuracyMeters ?? '?'} m${
                  g ? ` · ${Math.round(distanceMeters(loc.latitude, loc.longitude, g.latitude, g.longitude))} m from site` : ''
                }`}
          </dd>
        </>
      ) : null}
      {evidence?.signature ? (
        <>
          <dt className="text-muted-foreground">Signature</dt>
          <dd>{evidence.signature.signedName || 'Signed'}</dd>
        </>
      ) : null}
      {values
        ? Object.entries(values).map(([k, v]) => (
            <React.Fragment key={k}>
              <dt className="text-muted-foreground">{labelOf(k)}</dt>
              <dd>{typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v ?? '—')}</dd>
            </React.Fragment>
          ))
        : null}
    </dl>
  );
}
