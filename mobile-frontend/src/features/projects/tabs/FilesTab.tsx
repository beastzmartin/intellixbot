/**
 * Project files (repo unit 12): versioned list (latest per version group,
 * older versions on request), secure preview / download of any version,
 * description edit, delete, upload and new version.
 *
 * - Preview / download: GET …/files/{fileId}/download through a path built
 *   from validated ids, token in the header, response type must match, nothing
 *   written to disk; images and small text in the app (other types need the
 *   PROPOSED blob module, MOB9-002).
 * - Upload / new version: JSON with `contentBase64` (25 MB). Needs a device
 *   file (PROPOSED picker, DEC-132); without it the action explains why.
 * - Online only.
 */

import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Image, Platform, ScrollView, StyleSheet, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Modal} from '../../../design/components/Modal';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {fetchSecureText, safeProjectFilePath, secureImageSource} from '../../../infrastructure/downloads/secureAttachment';
import {getFilePicker, readPickedFileBase64} from '../../../infrastructure/files/filePicker';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {formatBytes, previewKind, TASK_ATTACHMENT_MAX_BYTES, validateUpload} from '../../tasks/collab/uploadRules';
import type {ConfirmedScope} from '../../workspaces/types';
import {deleteProjectFile, fetchProjectFiles, updateProjectFile, uploadProjectFile, uploadProjectFileVersion} from '../api';
import {canProject} from '../logic';
import type {ProjectDetail, ProjectFile, ProjectPermissions} from '../schemas';

/** Groups versions: latest first per group (versionGroupId, or the file itself for v1-only files). */
export function groupVersions(files: ReadonlyArray<ProjectFile>): Array<{latest: ProjectFile; older: ProjectFile[]}> {
  const groups = new Map<string, ProjectFile[]>();
  for (const f of files) {
    const key = f.versionGroupId ?? f.id;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  // A v1 file's own id can be the group id of its later versions.
  for (const [key, list] of [...groups.entries()]) {
    const root = groups.get(key);
    if (root != null && list.length === 1 && list[0]?.versionGroupId == null) {
      const later = [...groups.entries()].find(([k, l]) => k !== key && l.some(x => x.versionGroupId === key));
      if (later != null) {
        later[1].push(...list);
        groups.delete(key);
      }
    }
  }
  return [...groups.values()]
    .map(list => [...list].sort((a, b) => b.versionNumber - a.versionNumber))
    .map(list => ({latest: list[0] as ProjectFile, older: list.slice(1)}))
    .sort((a, b) => Date.parse(b.latest.createdAt) - Date.parse(a.latest.createdAt));
}

export function FilesTab({scope, project, perms}: {scope: ConfirmedScope; project: ProjectDetail; perms: ProjectPermissions | undefined}): React.JSX.Element {
  const tokens = useTheme();
  const online = useIsOnline();
  const canManage = canProject(useCapability('projects.update', scope), perms, 'manage_files');
  const picker = getFilePicker().isAvailable();
  const [busy, setBusy] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [preview, setPreview] = useState<ProjectFile | null>(null);
  const [editing, setEditing] = useState<{id: string; text: string} | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProjectFile | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useScopedQuery<ProjectFile[]>({scope, key: ['project-files', project.id], enabled: true, load: useCallback((s: AbortSignal) => fetchProjectFiles(scope, project.id, s), [scope, project.id])});
  const groups = useMemo(() => groupVersions(q.data ?? []), [q.data]);

  const reload = useCallback(() => {
    invalidateScoped(['project-files', project.id], scope);
    q.refresh();
  }, [scope, project.id, q]);

  const upload = async (versionOf: ProjectFile | null): Promise<void> => {
    if (busy != null) {
      return;
    }
    try {
      const file = await getFilePicker().pickFile();
      if (file == null) {
        return;
      }
      const issue = validateUpload(file, TASK_ATTACHMENT_MAX_BYTES);
      if (issue != null) {
        setNotice(issue.message);
        return;
      }
      setBusy(versionOf?.id ?? 'new');
      const read = await readPickedFileBase64(file, TASK_ATTACHMENT_MAX_BYTES);
      if (!read.ok) {
        setNotice(read.message);
        return;
      }
      const body = {originalFileName: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, contentBase64: read.base64};
      const w = versionOf == null ? await uploadProjectFile(scope, project.id, body) : await uploadProjectFileVersion(scope, project.id, versionOf.id, body);
      if (w.stillCurrent && !w.result.ok) {
        setNotice(w.result.problem.fieldIssues?.[0]?.message ?? w.result.problem.detail ?? 'Upload failed. Try again.');
      }
      reload();
    } catch (e) {
      setNotice(e instanceof Error ? e.message.replace(/^[A-Z_]+: /, '') : 'Could not open the file picker.');
    } finally {
      setBusy(null);
    }
  };

  const write = async (name: string, op: () => Promise<{result: {ok: boolean; problem?: {detail?: string | undefined}}; stillCurrent: boolean}>): Promise<void> => {
    if (busy != null) {
      return;
    }
    setBusy(name);
    try {
      const {result, stillCurrent} = await op();
      if (stillCurrent && !result.ok) {
        setNotice(result.problem?.detail ?? 'The server refused this.');
      }
      reload();
    } finally {
      setBusy(null);
    }
  };

  const row = (f: ProjectFile, isLatest: boolean, olderCount: number): React.JSX.Element => (
    <View key={f.id} style={[styles.card, {backgroundColor: tokens.surfaceSecondary, marginLeft: isLatest ? 0 : spacing.base}]}>
      <Text variant="labelMd" numberOfLines={1}>
        {f.originalFileName}
      </Text>
      <Text variant="bodySm" color="muted">
        v{f.versionNumber} · {formatBytes(f.sizeBytes)} · {f.uploader?.displayName ?? 'Member'} · {new Date(f.createdAt).toLocaleDateString()}
        {f.description != null && f.description !== '' ? ` · ${f.description}` : ''}
      </Text>
      <View style={styles.actions}>
        {f.downloadEnabled !== false && (
          <Button
            label="Open"
            variant="ghost"
            size="sm"
            disabled={!online}
            onPress={() => (previewKind(f.mimeType, f.sizeBytes) === 'none' ? setNotice('Preview is unavailable for this file type in this build. Open it from the web app.') : setPreview(f))}
          />
        )}
        {isLatest && olderCount > 0 && <Button label={expanded === f.id ? 'Hide versions' : `${olderCount} older version(s)`} variant="ghost" size="sm" onPress={() => setExpanded(e => (e === f.id ? null : f.id))} />}
        {isLatest && canManage && <Button label="New version" variant="ghost" size="sm" loading={busy === f.id} disabled={!online || !picker || busy != null} onPress={() => void upload(f)} />}
        {canManage && <Button label="Describe" variant="ghost" size="sm" disabled={!online} onPress={() => setEditing({id: f.id, text: f.description ?? ''})} />}
        {canManage && <Button label="Delete" variant="ghost" size="sm" disabled={!online} onPress={() => setConfirmDelete(f)} />}
      </View>
      {editing?.id === f.id && (
        <View style={styles.actions}>
          <View style={styles.flex}>
            <TextField value={editing.text} onChangeText={t => setEditing({id: f.id, text: t})} maxLength={1000} accessibilityLabel="File description" />
          </View>
          <Button label="Save" size="sm" onPress={() => void write('desc', () => updateProjectFile(scope, project.id, f.id, {description: editing.text.trim() === '' ? null : editing.text.trim()})).then(() => setEditing(null))} />
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.flex}>
    <ScrollView contentContainerStyle={styles.body}>
      {canManage && (
        <>
          <Button label="Upload a file" icon="upload" size="sm" loading={busy === 'new'} disabled={!online || !picker || busy != null} onPress={() => void upload(null)} />
          {!picker && <Text variant="bodySm" color="muted">Uploading from this device is not available in this build yet; files can be added from the web app.</Text>}
        </>
      )}
      {q.data == null && (q.status === 'loading' ? <ScreenState kind="loading" /> : <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={reload} />)}
      {q.data != null && groups.length === 0 && <ScreenState kind="empty" message="No files in this project." />}
      {groups.map(g => (
        <View key={g.latest.id}>
          {row(g.latest, true, g.older.length)}
          {expanded === g.latest.id && g.older.map(o => row(o, false, 0))}
        </View>
      ))}
      {preview != null && <Preview projectId={project.id} file={preview} onClose={() => setPreview(null)} />}
    </ScrollView>

    {confirmDelete != null && (
      <ConfirmActionSheet
        visible
        title={`Delete ${confirmDelete.originalFileName} v${confirmDelete.versionNumber}?`}
        summary="This removes this version from the project."
        confirmLabel="Delete"
        destructive
        busy={busy === 'del'}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          void write('del', () => deleteProjectFile(scope, project.id, target.id));
        }}
      />
    )}

    {notice != null && <Toast message={notice} />}
    </View>
  );
}

function Preview({projectId, file, onClose}: {projectId: string; file: ProjectFile; onClose: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const path = safeProjectFilePath(projectId, file.id);
  const kind = previewKind(file.mimeType, file.sizeBytes);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  React.useEffect(() => {
    if (kind !== 'text') {
      return;
    }
    let live = true;
    void fetchSecureText(path, file.mimeType).then(r => {
      if (live) {
        if (r.ok) {
          setText(r.text);
        } else {
          setError(r.message);
        }
      }
    });
    return () => {
      live = false;
    };
  }, [kind, path, file.mimeType]);
  const image = kind === 'image' ? secureImageSource(path) : null;
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: tokens.canvas,
            paddingTop: Platform.OS === 'android' ? Math.max(insets.top, spacing.base) : spacing.base,
            paddingBottom: Math.max(insets.bottom, spacing.base),
          },
        ]}
      >
        <View style={styles.actions}>
          <Text variant="headingSm" style={styles.flex} numberOfLines={1}>
            {file.originalFileName} · v{file.versionNumber}
          </Text>
          <Button label="Close" variant="ghost" size="sm" onPress={onClose} />
        </View>
        {image != null && (image.ok ? <Image source={image.source} resizeMode="contain" style={styles.image} accessibilityLabel={file.originalFileName} onError={() => setError('The image could not be loaded.')} /> : <Text color="danger">{image.message}</Text>)}
        {kind === 'text' && text == null && error == null && <ScreenState kind="loading" />}
        {text != null && (
          <ScrollView style={[styles.textBox, {backgroundColor: tokens.surfaceSecondary}]}>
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
  body: {
    padding: spacing.base,
    gap: spacing.xs,
    paddingBottom: spacing.xl * 2,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  card: {borderRadius: radius.md, padding: spacing.md, gap: 2, marginBottom: 4},
  actions: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 2},
  flex: {flex: 1},
  sheet: {flex: 1, paddingHorizontal: spacing.base, gap: spacing.sm},
  image: {flex: 1, width: '100%'},
  textBox: {flex: 1, borderRadius: radius.md, padding: spacing.sm},
});
