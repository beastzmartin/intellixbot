/**
 * Task files (repo unit 10).
 *
 * - List: GET /tasks/{id}/attachments (task.read).
 * - Upload from the device: POST /tasks/{id}/attachments/upload (multipart,
 *   25 MB), online only. Needs a native document picker (PROPOSED, DEC-132);
 *   without it the action explains why and the rest of the tab still works.
 *   The file is validated before sending; Cancel aborts the request; a failed
 *   upload keeps the picked file for Retry. fetch has no upload-progress
 *   events, so progress is shown as "Uploading N MB" with elapsed time
 *   (MOB10-004), never as a fake percentage.
 * - Link an existing stored file: the person enters the file id they were
 *   given; GET /files/assets/{id}?workspaceId= returns the server-checked
 *   metadata, shown for confirmation, then POST /tasks/{id}/attachments.
 * - Preview: images via <Image> with the auth header, small text files in
 *   memory (secureAttachment.ts). Other types need a native file module.
 * - Remove: DELETE /attachments/{id} (task.update + project edit).
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Image, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {Modal} from '../../../design/components/Modal';
import {ScreenState} from '../../../design/components/ScreenState';
import {Sheet} from '../../../design/components/Sheet';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, spacing, useTheme} from '../../../design/theme';
import {
  isNativeDocumentViewerAvailable,
  openAuthenticatedDocument,
} from '../../../infrastructure/downloads/documentViewer';
import {
  attachmentImageSource,
  fetchAttachmentText,
  safeAttachmentPath,
} from '../../../infrastructure/downloads/secureAttachment';
import {getFilePicker, type PickedFile} from '../../../infrastructure/files/filePicker';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {ConfirmedScope} from '../../workspaces/types';
import {deleteAttachment, fetchAttachments, fetchFileAsset, linkAssetToTask, uploadTaskAttachment} from '../api/collaboration';
import type {FileAsset, TaskAttachment} from '../api/collabSchemas';
import {formatBytes, previewKind, validateUpload} from '../collab/uploadRules';

type UploadState =
  | {phase: 'idle'}
  | {phase: 'uploading'; file: PickedFile; startedAt: number}
  | {phase: 'failed'; file: PickedFile; message: string}
  | {phase: 'invalid'; message: string};

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  actionCapabilities?: {
    canUploadAttachment?: boolean | undefined;
    canDeleteOwnAttachment?: boolean | undefined;
    canModerateAttachments?: boolean | undefined;
  } | null | undefined;
}

export function FilesTab({scope, taskId, actionCapabilities}: Props): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canRead = useCapability('tasks.discuss.read', scope) === 'allowed';
  const canAttachWs = useCapability('tasks.attach', scope) === 'allowed';
  const canDeleteOwnWs = useCapability('tasks.attach.deleteOwn', scope) === 'allowed';
  const canModerateWs = useCapability('tasks.attach.moderate', scope) === 'allowed';
  const canAttach = canAttachWs && (actionCapabilities == null || actionCapabilities.canUploadAttachment === true);
  const canDeleteOwnAttachment = canDeleteOwnWs && (actionCapabilities == null || actionCapabilities.canDeleteOwnAttachment === true);
  const canModerateAttachments = canModerateWs && (actionCapabilities == null || actionCapabilities.canModerateAttachments === true);
  const canUseFiles = useCapability('files.workspace', scope) === 'allowed';
  const pickerAvailable = getFilePicker().isAvailable();
  const [upload, setUpload] = useState<UploadState>({phase: 'idle'});
  const [now, setNow] = useState(Date.now());
  const cancelRef = useRef<AbortController | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDisclosure, setLinkDisclosure] = useState(false);
  const [preview, setPreview] = useState<TaskAttachment | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<TaskAttachment | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useScopedQuery<TaskAttachment[]>({
    scope,
    key: ['task-attachments', taskId],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchAttachments(scope, taskId, signal), [scope, taskId]),
  });

  useEffect(() => {
    if (upload.phase !== 'uploading') {
      return;
    }
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [upload.phase]);

  // Abort an in-flight upload when the tab goes away.
  useEffect(() => () => cancelRef.current?.abort(), []);

  const send = useCallback(
    async (file: PickedFile) => {
      const issue = validateUpload(file);
      if (issue != null) {
        setUpload({phase: 'invalid', message: issue.message});
        return;
      }
      const controller = new AbortController();
      cancelRef.current = controller;
      setUpload({phase: 'uploading', file, startedAt: Date.now()});
      const {result, stillCurrent} = await uploadTaskAttachment(scope, taskId, {uri: file.uri, name: file.name, mimeType: file.mimeType}, controller.signal);
      cancelRef.current = null;
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setUpload({phase: 'idle'});
        invalidateScoped(['task-attachments', taskId], scope);
        q.refresh();
        return;
      }
      if (result.isCancelled) {
        setUpload({phase: 'idle'});
        // A cancel after the server finished still attaches the file: re-read to show the truth.
        q.refresh();
        return;
      }
      const fieldMsg = result.problem.fieldIssues?.[0]?.message;
      setUpload({
        phase: 'failed',
        file,
        message: result.isNetworkError ? 'The connection dropped. Check whether the file appears below before retrying.' : fieldMsg ?? result.problem.detail ?? 'The upload failed.',
      });
      q.refresh();
    },
    [scope, taskId, q],
  );

  const pick = useCallback(async () => {
    try {
      const file = await getFilePicker().pickFile();
      if (file != null) {
        await send(file);
      }
    } catch (e) {
      setUpload({phase: 'invalid', message: e instanceof Error ? e.message.replace(/^[A-Z_]+: /, '') : 'Could not open the file picker.'});
    }
  }, [send]);

  const executeRemove = useCallback(
    async (a: TaskAttachment) => {
      setRemoving(a.id);
      try {
        const {result, stillCurrent} = await deleteAttachment(scope, a.id);
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setNotice(result.problem.detail ?? 'You may not be allowed to remove this file.');
        }
        invalidateScoped(['task-attachments', taskId], scope);
        q.refresh();
      } finally {
        setRemoving(null);
      }
    },
    [scope, taskId, q],
  );

  if (!canRead) {
    return <ScreenState kind="denied" message="You cannot see this task's files." />;
  }

  const items = q.data ?? [];

  const cardSurface = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;

  return (
    <View style={styles.flex}>
    <ScrollView style={styles.flex} contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
      {canAttach && (
        <View style={[styles.box, {backgroundColor: cardSurface}]}>
          {upload.phase === 'uploading' ? (
            <View style={styles.uploadRow} accessibilityLiveRegion="polite">
              <ActivityIndicator color={tokens.brandPrimary} />
              <View style={styles.flex}>
                <Text numberOfLines={1}>{upload.file.name}</Text>
                <Text variant="bodySm" color="muted">
                  Uploading {formatBytes(upload.file.sizeBytes)} · {Math.max(0, Math.round((now - upload.startedAt) / 1000))}s
                </Text>
              </View>
              <Button label="Cancel" variant="secondary" size="sm" onPress={() => cancelRef.current?.abort()} accessibilityLabel="Cancel upload" />
            </View>
          ) : (
            <>
              <View style={styles.actions}>
                <Button
                  label="Upload from device"
                  icon="upload"
                  size="sm"
                  disabled={!online || !pickerAvailable}
                  onPress={() => void pick()}
                  accessibilityLabel="Upload a file from this device"
                />
              </View>
              {canUseFiles && (
                <MoreOptionsToggle
                  label="Link existing asset ID"
                  expanded={linkDisclosure}
                  onToggle={() => setLinkDisclosure(v => !v)}
                >
                  <Button
                    label="Link a stored file"
                    variant="secondary"
                    size="sm"
                    disabled={!online}
                    onPress={() => setLinkOpen(true)}
                  />
                </MoreOptionsToggle>
              )}
              {!online && (
                <Text variant="bodySm" color="muted">
                  Uploading and linking files need a connection.
                </Text>
              )}
              {online && !pickerAvailable && (
                <Text variant="bodySm" color="muted">
                  Picking files from this device is not available in this build yet. You can still link a stored file by its id.
                </Text>
              )}
              {upload.phase === 'invalid' && (
                <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
                  {upload.message}
                </Text>
              )}
              {upload.phase === 'failed' && (
                <View style={styles.failed} accessibilityLiveRegion="polite">
                  <Text variant="bodySm" color="danger">
                    {upload.file.name}: {upload.message}
                  </Text>
                  <View style={styles.actions}>
                    <Button label="Retry" size="sm" disabled={!online} onPress={() => void send(upload.file)} />
                    <Button label="Dismiss" variant="ghost" size="sm" onPress={() => setUpload({phase: 'idle'})} />
                  </View>
                </View>
              )}
            </>
          )}
        </View>
      )}

      {q.status === 'loading' && <ScreenState kind="loading" />}
      {q.data == null && (q.status === 'error' || q.status === 'offline' || q.status === 'denied') && (
        <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={q.refresh} />
      )}
      {q.data != null && items.length === 0 && <ScreenState kind="empty" message="No files on this task." />}

      {items.map(a => {
        const kind = previewKind(a.mimeType, a.sizeBytes);
        return (
          <View key={a.id} style={[styles.file, {backgroundColor: cardSurface}]}>
            <View style={[styles.fileIcon, {backgroundColor: tokens.surfaceTertiary}]}>
              <Icon name="file-text" color={tokens.textSecondary} size={18} />
            </View>
            <View style={styles.flex}>
              <Text variant="labelMd" numberOfLines={1}>
                {a.originalFileName}
              </Text>
              <Text variant="caption" color="muted">
                {formatBytes(a.sizeBytes)} · {a.uploader?.displayName ?? 'Member'}
                {a.status != null && a.status !== 'ATTACHED' ? ` · ${a.status.toLowerCase()}` : ''}
              </Text>
            </View>
            {a.downloadEnabled !== false && (
              <IconButton
                icon="eye"
                label={`Preview ${a.originalFileName}`}
                color={
                  kind === 'none' && !isNativeDocumentViewerAvailable()
                    ? tokens.textMuted
                    : tokens.brandPrimary
                }
                onPress={() => {
                  if (kind !== 'none') {
                    setPreview(a);
                    return;
                  }
                  if (!isNativeDocumentViewerAvailable()) {
                    setNotice('Preview is unavailable for this file type in this build. Open it on the web app.');
                    return;
                  }
                  const path = safeAttachmentPath(a.id, false);
                  if (path == null) {
                    setNotice('Invalid attachment identifier.');
                    return;
                  }
                  void openAuthenticatedDocument({
                    path,
                    fileName: a.originalFileName,
                    mimeType: a.mimeType || 'application/octet-stream',
                  }).then(res => {
                    if (!res.ok) {
                      setNotice(res.failure.message);
                    }
                  });
                }}
              />
            )}
            {(canModerateAttachments || (a.uploadedBy === scope.accountId && canDeleteOwnAttachment)) && (
              <IconButton
                icon="trash"
                label={`Remove ${a.originalFileName}`}
                color={tokens.semanticDanger}
                disabled={removing === a.id}
                onPress={() => setConfirmRemove(a)}
              />
            )}
          </View>
        );
      })}
    </ScrollView>

      {notice != null && <Toast message={notice} />}

      {confirmRemove != null && (
        <ConfirmActionSheet
          visible
          title="Remove file?"
          summary={`“${confirmRemove.originalFileName}” will be removed from this task.`}
          confirmLabel="Remove"
          destructive
          busy={removing === confirmRemove.id}
          onClose={() => setConfirmRemove(null)}
          onConfirm={() => {
            const target = confirmRemove;
            setConfirmRemove(null);
            void executeRemove(target);
          }}
        />
      )}

      {linkOpen && (
        <LinkAssetSheet
          scope={scope}
          taskId={taskId}
          onClose={() => setLinkOpen(false)}
          onLinked={() => {
            setLinkOpen(false);
            invalidateScoped(['task-attachments', taskId], scope);
            q.refresh();
          }}
        />
      )}
      {preview != null && <PreviewSheet attachment={preview} onClose={() => setPreview(null)} />}
    </View>
  );
}

function LinkAssetSheet({scope, taskId, onClose, onLinked}: {scope: ConfirmedScope; taskId: string; onClose: () => void; onLinked: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const [assetId, setAssetId] = useState('');
  const [asset, setAsset] = useState<FileAsset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const look = async (): Promise<void> => {
    const id = assetId.trim();
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id) || busy) {
      setError('Enter the file id exactly as you received it.');
      return;
    }
    setBusy(true);
    setError(null);
    setAsset(null);
    try {
      const r = await fetchFileAsset(scope, id, undefined);
      if (r == null) {
        return;
      }
      if (!r.ok) {
        setError(r.status === 403 || r.status === 404 ? 'No file with this id is available to you in this workspace.' : r.problem.detail ?? 'Could not read this file.');
        return;
      }
      const issue = validateUpload({name: r.data.originalFileName, mimeType: r.data.mimeType, sizeBytes: r.data.sizeBytes});
      if (issue != null) {
        setError(issue.message);
        return;
      }
      setAsset(r.data);
    } finally {
      setBusy(false);
    }
  };

  const link = async (): Promise<void> => {
    if (asset == null || busy) {
      return;
    }
    setBusy(true);
    try {
      const {result, stillCurrent} = await linkAssetToTask(scope, taskId, asset);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        onLinked();
      } else {
        setError(result.problem.detail ?? 'The file could not be linked.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Link a stored file"
      subtitle="Enter a workspace file id to attach it to this task."
      onClose={onClose}
      footer={
        <View style={styles.sheetFooter}>
          <Button label="Cancel" variant="secondary" onPress={onClose} />
          {asset == null ? (
            <Button label="Find file" loading={busy} onPress={() => void look()} />
          ) : (
            <Button label="Attach to task" loading={busy} onPress={() => void link()} />
          )}
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <TextField
          label="File id"
          value={assetId}
          onChangeText={t => {
            setAssetId(t);
            setAsset(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="File id"
          error={error}
          accessibilityLabel="File id"
        />
        {asset != null && (
          <View style={[styles.box, {backgroundColor: tokens.surfaceSecondary}]}>
            <Text variant="labelMd">{asset.originalFileName}</Text>
            <Text variant="bodySm" color="muted">
              {asset.mimeType} · {formatBytes(asset.sizeBytes)}
            </Text>
          </View>
        )}
      </View>
    </Sheet>
  );
}

function PreviewSheet({attachment, onClose}: {attachment: TaskAttachment; onClose: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const kind = previewKind(attachment.mimeType, attachment.sizeBytes);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const image = kind === 'image' ? attachmentImageSource(attachment.id) : null;

  useEffect(() => {
    if (kind !== 'text') {
      return;
    }
    let live = true;
    void fetchAttachmentText(attachment.id, attachment.mimeType).then(r => {
      if (!live) {
        return;
      }
      if (r.ok) {
        setText(r.text);
      } else {
        setError(r.message);
      }
    });
    return () => {
      live = false;
    };
  }, [attachment.id, attachment.mimeType, kind]);

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: tokens.canvas,
            paddingTop: Math.max(insets.top, spacing.base),
            paddingBottom: Math.max(insets.bottom, spacing.base),
          },
        ]}
      >
        <View style={styles.previewHead}>
          <Text variant="headingSm" numberOfLines={1} style={styles.flex}>
            {attachment.originalFileName}
          </Text>
          <Button label="Close" variant="ghost" size="sm" onPress={onClose} />
        </View>
        {image != null && image.ok && (
          <Image source={image.source} resizeMode="contain" style={styles.image} accessibilityLabel={`Image ${attachment.originalFileName}`} onError={() => setError('The image could not be loaded.')} />
        )}
        {image != null && !image.ok && <Text color="danger">{image.message}</Text>}
        {kind === 'text' && text == null && error == null && <ScreenState kind="loading" />}
        {text != null && (
          <ScrollView style={[styles.textBox, {borderColor: tokens.hairline}]}>
            <Text variant="codeRegular" selectable>
              {text}
            </Text>
          </ScrollView>
        )}
        {error != null && <Text color="danger">{error}</Text>}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: {padding: spacing.base, gap: spacing.sm, paddingBottom: spacing['2xl']},
  flex: {flex: 1},
  box: {padding: spacing.md, borderRadius: radius.lg, gap: spacing.xs},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center'},
  uploadRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  failed: {gap: spacing.xs},
  file: {flexDirection: 'row', alignItems: 'center', padding: spacing.md, borderRadius: radius.lg, gap: spacing.sm},
  fileIcon: {width: 36, height: 36, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center'},
  sheet: {flex: 1, paddingHorizontal: spacing.base, gap: spacing.sm},
  sheetBody: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.sm},
  sheetFooter: {flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  previewHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  image: {flex: 1, width: '100%'},
  textBox: {flex: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: spacing.sm},
});
