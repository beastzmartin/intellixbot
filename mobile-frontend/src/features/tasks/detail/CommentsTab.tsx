/**
 * Task comments & voice messages (repo unit 10 + Graphite 2.0 Part 1 Stage 6).
 *
 * - Virtualized `<FlatList>` with independent scroll inside TaskDetailScreen.
 * - Pinned bottom composer above the keyboard with `@mention` suggestions,
 *   reply targeting, and voice-note attachment / fail-closed native recording.
 * - Voice message bubble with authenticated playback (`audioPlayer.ts`),
 *   neutral progress bar, JetBrains Mono duration/position, transcript toggle,
 *   and honest unavailable states (never simulated).
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../../api/scoped';
import {ConfirmActionSheet} from '../../../design/components/ActionMenuSheet';
import {Avatar} from '../../../design/components/Avatar';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {Toast} from '../../../design/components/Toast';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {getAudioPlayer, type AudioPlayerSession, type PlaybackSnapshot} from '../../../infrastructure/audio/audioPlayer';
import {getAudioFilePicker, getAudioRecorder, SUPPORTED_AUDIO_EXTENSIONS} from '../../../infrastructure/audio/audioRecorder';
import {getSpeechRecognizer} from '../../../infrastructure/audio/speechRecognizer';
import {getFilePicker} from '../../../infrastructure/files/filePicker';
import {classifyNativeError} from '../../../infrastructure/native/nativeErrors';
import {outboxQueue, type OutboxMutation} from '../../../infrastructure/offline/outboxQueue';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {realtimeClient} from '../../../infrastructure/realtime';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  deleteComment,
  editVoiceTranscript,
  fetchComments,
  postComment,
  retryVoiceTranscript,
  toggleReaction,
  uploadTaskAttachment,
} from '../api/collaboration';
import type {TaskComment} from '../api/collabSchemas';
import {
  activeMentionQuery,
  encodeMentions,
  filterCandidates,
  insertMention,
  renderMentions,
  type ChosenMention,
  type MentionCandidate,
} from '../collab/mentions';
import {fileExtension} from '../collab/uploadRules';
import {usePickerContext} from '../pickers/TaskPickerFields';

const PAGE = 20;
const REACTIONS: ReadonlyArray<{emoji: string; name: string}> = [
  {emoji: '👍', name: 'thumbs up'},
  {emoji: '🎉', name: 'celebrate'},
  {emoji: '👀', name: 'looking'},
  {emoji: '✅', name: 'done'},
];

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

interface Props {
  scope: ConfirmedScope;
  taskId: string;
  projectId: string | null;
  /** Names of people typing, from comment.typing.changed (self excluded by the caller). */
  typingNames: ReadonlyArray<string>;
  actionCapabilities?: {
    canComment?: boolean | undefined;
    canDeleteOwnComment?: boolean | undefined;
    canModerateComments?: boolean | undefined;
    canUploadAttachment?: boolean | undefined;
  } | null | undefined;
}

export function CommentsTab({scope, taskId, projectId, typingNames, actionCapabilities}: Props): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const online = useIsOnline();
  const canRead = useCapability('tasks.discuss.read', scope) === 'allowed';
  const canCommentWs = useCapability('tasks.comment', scope) === 'allowed';
  const canDeleteOwnWs = useCapability('tasks.comment.deleteOwn', scope) === 'allowed';
  const canModerateWs = useCapability('tasks.comment.moderate', scope) === 'allowed';
  const canAttachWs = useCapability('tasks.attach', scope) === 'allowed';
  const canComment = canCommentWs && (actionCapabilities == null || actionCapabilities.canComment === true);
  const canDeleteOwnComment = canDeleteOwnWs && (actionCapabilities == null || actionCapabilities.canDeleteOwnComment === true);
  const canModerateComments = canModerateWs && (actionCapabilities == null || actionCapabilities.canModerateComments === true);
  const canAttach = canAttachWs && (actionCapabilities == null || actionCapabilities.canUploadAttachment === true);
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const [chosen, setChosen] = useState<ChosenMention[]>([]);
  const [replyingTo, setReplyingTo] = useState<{id: string; author: string} | null>(null);
  const [voiceTrayOpen, setVoiceTrayOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [transcribeVoice, setTranscribeVoice] = useState(true);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [busyComment, setBusyComment] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pages, setPages] = useState(1);
  const typingRef = useRef(false);
  const uploadCancelRef = useRef<AbortController | null>(null);
  const dictateBaseRef = useRef('');

  useEffect(() => () => uploadCancelRef.current?.abort(), []);
  useEffect(() => {
    let active = true;
    void getSpeechRecognizer()
      .isSupported()
      .then(ok => {
        if (active) {
          setSpeechSupported(ok);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
      void getSpeechRecognizer().cancelListening();
    };
  }, []);

  useEffect(() => {
    if (notice == null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const q = useScopedQuery<TaskComment[]>({
    scope,
    key: ['task-comments', taskId],
    enabled: canRead,
    load: useCallback((signal: AbortSignal) => fetchComments(scope, taskId, signal), [scope, taskId]),
  });
  const members = usePickerContext(scope, projectId, canComment);

  const [queued, setQueued] = useState<ReadonlyArray<OutboxMutation>>([]);
  useEffect(() => {
    void outboxQueue.ensureLoaded().then(() => setQueued(outboxQueue.getForScope(scope)));
    return outboxQueue.subscribe(() => setQueued(outboxQueue.getForScope(scope)));
  }, [scope]);
  const myQueued = useMemo(
    () => queued.filter((m): m is Extract<OutboxMutation, {kind: 'task.comment'}> => m.kind === 'task.comment' && m.payload.taskId === taskId),
    [queued, taskId],
  );

  const candidates: MentionCandidate[] = useMemo(
    () => (members.data?.eligibleMembers ?? []).map(m => ({userId: m.userId, displayName: m.user?.displayName ?? 'Member'})),
    [members.data],
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of candidates) {
      map.set(c.userId.toLowerCase(), c.displayName);
    }
    for (const c of q.data ?? []) {
      for (const m of c.mentions ?? []) {
        if (m.user?.id != null && m.user.displayName != null) {
          map.set(m.user.id.toLowerCase(), m.user.displayName);
        }
      }
      if (c.author?.displayName != null) {
        map.set(c.authorId.toLowerCase(), c.author.displayName);
      }
    }
    return map;
  }, [candidates, q.data]);

  const topLevel = useMemo(() => (q.data ?? []).filter(c => c.parentCommentId == null), [q.data]);
  const shown = topLevel.slice(Math.max(0, topLevel.length - pages * PAGE));
  const hiddenCount = topLevel.length - shown.length;

  const mention = activeMentionQuery(text, cursor);
  const suggestions = mention != null ? filterCandidates(candidates, mention.query) : [];

  const stopTyping = useCallback(() => {
    if (typingRef.current) {
      typingRef.current = false;
      realtimeClient.sendPresence('typing:stop', taskId);
    }
  }, [taskId]);
  useEffect(() => stopTyping, [stopTyping]);

  const onChangeText = useCallback(
    (t: string): void => {
      setText(t);
      setSendError(null);
      if (t.trim() !== '' && !typingRef.current) {
        typingRef.current = true;
        realtimeClient.sendPresence('typing:start', taskId);
      } else if (t.trim() === '') {
        stopTyping();
      }
    },
    [stopTyping, taskId],
  );

  const send = useCallback(async () => {
    const trimmed = text.trim();
    if (trimmed === '' || sending) {
      return;
    }
    const {content} = encodeMentions(trimmed, chosen);
    setSending(true);
    setSendError(null);
    stopTyping();
    try {
      if (!online) {
        await outboxQueue.enqueueTaskComment(scope, {
          taskId,
          content,
          ...(replyingTo != null ? {parentCommentId: replyingTo.id} : {}),
        });
        setText('');
        setChosen([]);
        setReplyingTo(null);
        return;
      }
      const {result, stillCurrent} = await postComment(scope, taskId, {
        content,
        ...(replyingTo != null ? {parentCommentId: replyingTo.id} : {}),
      });
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setText('');
        setChosen([]);
        setReplyingTo(null);
        invalidateScoped(['task-comments', taskId], scope);
        q.refresh();
      } else if (result.isNetworkError) {
        await outboxQueue.enqueueTaskComment(scope, {
          taskId,
          content,
          ...(replyingTo != null ? {parentCommentId: replyingTo.id} : {}),
        });
        setText('');
        setChosen([]);
        setReplyingTo(null);
        setSendError('Connection lost. Your comment will be sent when you are back online.');
      } else {
        const issue = result.problem.fieldIssues?.find(i => i.field === 'content');
        setSendError(issue?.message ?? result.problem.detail ?? 'Your comment could not be posted.');
      }
    } finally {
      setSending(false);
    }
  }, [text, sending, chosen, stopTyping, online, scope, taskId, replyingTo, q]);

  const uploadAndPostVoice = useCallback(
    async (file: {uri: string; name: string; mimeType: string; durationSeconds?: number | undefined}) => {
      if (!online) {
        setVoiceError('Posting a voice note requires an active connection.');
        return;
      }
      setVoiceUploading(true);
      setVoiceError(null);
      const ctl = new AbortController();
      uploadCancelRef.current = ctl;
      try {
        const up = await uploadTaskAttachment(scope, taskId, {uri: file.uri, name: file.name, mimeType: file.mimeType}, ctl.signal);
        if (!up.stillCurrent) {
          return;
        }
        if (!up.result.ok) {
          setVoiceError(up.result.problem.detail ?? 'Could not upload audio clip.');
          return;
        }
        const caption = text.trim() !== '' ? encodeMentions(text.trim(), chosen).content : '';
        const duration =
          file.durationSeconds != null && Number.isFinite(file.durationSeconds) && file.durationSeconds >= 1
            ? Math.min(1800, Math.round(file.durationSeconds))
            : undefined;
        const posted = await postComment(scope, taskId, {
          content: caption,
          voiceAttachmentId: up.result.data.id,
          ...(duration != null ? {voiceDurationSeconds: duration} : {}),
          transcribe: transcribeVoice,
          ...(replyingTo != null ? {parentCommentId: replyingTo.id} : {}),
        });
        if (!posted.stillCurrent) {
          return;
        }
        if (!posted.result.ok) {
          setVoiceError(posted.result.problem.detail ?? 'Could not post voice comment.');
          return;
        }
        setText('');
        setChosen([]);
        setReplyingTo(null);
        setVoiceTrayOpen(false);
        invalidateScoped(['task-comments', taskId], scope);
        invalidateScoped(['task-attachments', taskId], scope);
        q.refresh();
      } finally {
        uploadCancelRef.current = null;
        setVoiceUploading(false);
      }
    },
    [online, scope, taskId, text, chosen, transcribeVoice, replyingTo, q],
  );

  const handleToggleNativeRecord = useCallback(async () => {
    const recorder = getAudioRecorder();
    if (!recorder.isAvailable()) {
      setVoiceError('Microphone recording requires the native audio recorder module in this build.');
      return;
    }
    setVoiceError(null);
    if (!recording) {
      try {
        await recorder.startRecording();
        setRecording(true);
      } catch (err) {
        const classified = classifyNativeError(err, 'Could not start recording.');
        setVoiceError(
          classified.kind === 'permission-denied' || classified.kind === 'permission-denied-permanent'
            ? 'Microphone permission denied. Allow microphone access in Settings to record voice notes.'
            : classified.message,
        );
      }
      return;
    }
    try {
      const payload = await recorder.stopRecording();
      setRecording(false);
      if (payload.uri == null) {
        setVoiceError('Recorded audio has no file URI to upload.');
        return;
      }
      await uploadAndPostVoice({
        uri: payload.uri,
        name: payload.fileName,
        mimeType: payload.mimeType,
        durationSeconds: payload.durationSeconds,
      });
    } catch (err) {
      setRecording(false);
      setVoiceError(classifyNativeError(err, 'Could not finish recording.').message);
    }
  }, [recording, uploadAndPostVoice]);

  const handleToggleDictate = useCallback(async () => {
    const speech = getSpeechRecognizer();
    setVoiceError(null);
    if (dictating) {
      await speech.stopListening().catch(() => undefined);
      setDictating(false);
      return;
    }
    dictateBaseRef.current = text.trim();
    setDictating(true);
    try {
      await speech.startListening(undefined, ev => {
        if (ev.type === 'partial' || ev.type === 'final') {
          const next = dictateBaseRef.current ? `${dictateBaseRef.current} ${ev.text}` : ev.text;
          onChangeText(next);
          if (ev.type === 'final') {
            dictateBaseRef.current = next.trim();
          }
        } else if (ev.type === 'error') {
          setDictating(false);
          setVoiceError(ev.failure.message);
        } else if (ev.type === 'end') {
          setDictating(false);
        }
      });
    } catch (err) {
      setDictating(false);
      setVoiceError(classifyNativeError(err, 'Live speech dictation unavailable.').message);
    }
  }, [dictating, onChangeText, text]);

  const handleAttachAudioFile = useCallback(async () => {
    setVoiceError(null);
    const audioPicker = getAudioFilePicker();
    if (audioPicker.isAvailable()) {
      try {
        const picked = await audioPicker.pickAudioFile();
        if (picked == null || picked.uri == null) {
          return;
        }
        await uploadAndPostVoice({
          uri: picked.uri,
          name: picked.fileName,
          mimeType: picked.mimeType,
          durationSeconds: picked.durationSeconds,
        });
      } catch (err) {
        setVoiceError(classifyNativeError(err, 'Could not pick audio file.').message);
      }
      return;
    }
    const picker = getFilePicker();
    if (!picker.isAvailable()) {
      setVoiceError('Picking audio files requires native document picker linking in this build.');
      return;
    }
    let picked = null;
    try {
      picked = await picker.pickFile();
    } catch (err) {
      setVoiceError(classifyNativeError(err, 'Could not open file picker.').message);
      return;
    }
    if (picked == null) {
      return;
    }
    const ext = fileExtension(picked.name).replace(/^\./, '');
    const isAudioMime = picked.mimeType.toLowerCase().startsWith('audio/');
    const isAudioExt = (SUPPORTED_AUDIO_EXTENSIONS as ReadonlyArray<string>).includes(ext);
    if (!isAudioMime && !isAudioExt) {
      setVoiceError('Choose an audio file (.m4a, .mp3, .wav, .ogg, .aac).');
      return;
    }
    await uploadAndPostVoice({
      uri: picked.uri,
      name: picked.name,
      mimeType: isAudioMime ? picked.mimeType : `audio/${ext || 'mp4'}`,
    });
  }, [uploadAndPostVoice]);

  const transcriptAction = useCallback<TranscriptAction>(
    async (commentId, action, text) => {
      const {result, stillCurrent} =
        action === 'retry'
          ? await retryVoiceTranscript(scope, taskId, commentId)
          : await editVoiceTranscript(scope, taskId, commentId, text ?? '');
      if (!stillCurrent) return;
      q.refresh();
      if (!result.ok) throw new Error(result.problem.detail ?? 'Transcript not updated. Try again.');
    },
    [scope, taskId, q],
  );

  const react = useCallback(
    async (commentId: string, emoji: string) => {
      if (busyComment != null) {
        return;
      }
      setBusyComment(commentId);
      try {
        const {result, stillCurrent} = await toggleReaction(scope, taskId, commentId, emoji);
        if (stillCurrent) {
          if (!result.ok) {
            setNotice(result.problem.detail ?? 'Reaction not saved. Try again.');
          }
          q.refresh();
        }
      } finally {
        setBusyComment(null);
      }
    },
    [busyComment, scope, taskId, q],
  );

  const executeRemove = useCallback(
    async (commentId: string) => {
      setBusyComment(commentId);
      try {
        const {result, stillCurrent} = await deleteComment(scope, commentId);
        if (!stillCurrent) {
          return;
        }
        if (!result.ok) {
          setNotice(result.problem.detail ?? 'You may not be allowed to delete this comment.');
        }
        q.refresh();
      } finally {
        setBusyComment(null);
      }
    },
    [scope, q],
  );

  if (!canRead) {
    return <ScreenState kind="denied" message="You cannot read comments on this task." />;
  }

  const cardSurface = tokens.surface === tokens.surfaceSecondary ? tokens.surfaceElevated : tokens.surfaceSecondary;
  const nativeRecorderSupported = getAudioRecorder().isAvailable();
  const audioFileSupported = getAudioFilePicker().isAvailable() || getFilePicker().isAvailable();

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={92}
    >
      {q.status === 'loading' && q.data == null ? (
        <ScreenState kind="loading" />
      ) : (q.status === 'error' || q.status === 'offline' || q.status === 'denied') && q.data == null ? (
        <ScreenState kind={q.status === 'denied' ? 'denied' : q.status === 'offline' ? 'offline' : 'error'} message={q.error} onRetry={q.refresh} />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={c => c.id}
          refreshing={q.refreshing}
          onRefresh={q.refresh}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={
            hiddenCount > 0 ? (
              <Button label={`Show ${Math.min(PAGE, hiddenCount)} earlier`} variant="ghost" size="sm" onPress={() => setPages(p => p + 1)} />
            ) : null
          }
          ListEmptyComponent={
            myQueued.length === 0 ? <ScreenState kind="empty" message="No comments yet. Start the conversation below." /> : null
          }
          renderItem={({item}) => (
            <CommentItem
              comment={item}
              names={names}
              me={scope.accountId}
              canComment={canComment}
              canDelete={canModerateComments || (scope.accountId !== '' && item.authorId === scope.accountId && canDeleteOwnComment)}
              canModerateDelete={canModerateComments}
              canDeleteOwn={canDeleteOwnComment}
              busy={busyComment === item.id}
              surfaceColor={cardSurface}
              onReply={() => setReplyingTo({id: item.id, author: item.author?.displayName ?? 'Member'})}
              onReact={emoji => void react(item.id, emoji)}
              onDelete={targetId => setConfirmDeleteId(targetId)}
              onTranscript={transcriptAction}
            />
          )}
          ListFooterComponent={
            <View style={styles.footerItems}>
              {myQueued.map(m => (
                <View key={m.localMutationId} style={[styles.comment, {backgroundColor: cardSurface}]}>
                  <Text variant="bodySm" color={m.status === 'conflict' || m.status === 'failed' ? 'danger' : 'muted'}>
                    {m.status === 'queued' || m.status === 'syncing' ? 'Waiting to send' : m.lastError ?? 'Not sent'}
                  </Text>
                  <Text>{renderMentions(m.payload.content, names).map(s => s.text).join('')}</Text>
                  {(m.status === 'failed' || m.status === 'conflict') && (
                    <Button label="Discard" variant="ghost" size="sm" onPress={() => void outboxQueue.remove(m.localMutationId)} />
                  )}
                </View>
              ))}
              {typingNames.length > 0 && (
                <Text variant="caption" color="muted" accessibilityLiveRegion="polite">
                  {typingNames.length === 1 ? `${typingNames[0]} is typing…` : `${typingNames.length} people are typing…`}
                </Text>
              )}
            </View>
          }
        />
      )}

      {canComment ? (
        <View
          style={[
            styles.composerDock,
            {
              backgroundColor: tokens.surface,
              borderTopColor: tokens.hairline,
              paddingBottom: Math.max(insets.bottom, spacing.sm),
            },
          ]}
        >
          {replyingTo != null && (
            <View style={[styles.replyBanner, {backgroundColor: tokens.surfaceSecondary}]}>
              <Text variant="caption" color="secondary" style={styles.flex}>
                Replying to {replyingTo.author}
              </Text>
              <IconButton icon="close" label="Cancel reply" onPress={() => setReplyingTo(null)} />
            </View>
          )}

          {suggestions.length > 0 && (
            <View style={[styles.suggest, {backgroundColor: cardSurface}]} accessibilityRole="menu">
              {suggestions.map(s => (
                <Pressable
                  key={s.userId}
                  onPress={() => {
                    const next = insertMention(text, cursor, s);
                    setText(next.text);
                    setCursor(next.cursor);
                    setChosen(prev => [...prev, s]);
                  }}
                  accessibilityRole="menuitem"
                  accessibilityLabel={`Mention ${s.displayName}`}
                  style={({pressed}) => [styles.suggestRow, pressed && {backgroundColor: tokens.surfacePressed}]}
                >
                  <Text variant="bodyMd">{s.displayName}</Text>
                </Pressable>
              ))}
            </View>
          )}

          {voiceTrayOpen && canAttach && (
            <View style={[styles.voiceTray, {backgroundColor: cardSurface}]}>
              <View style={styles.voiceTrayHead}>
                <Text variant="labelSm">Voice note</Text>
                <View style={styles.transcribeToggle}>
                  <Text variant="caption" color="secondary">
                    AI transcript
                  </Text>
                  <Switch
                    value={transcribeVoice}
                    onValueChange={setTranscribeVoice}
                    accessibilityLabel="Transcribe voice note with AI"
                    trackColor={{true: tokens.brandFill, false: tokens.borderStrong}}
                  />
                </View>
              </View>
              <View style={styles.voiceTrayActions}>
                {nativeRecorderSupported && (
                  <Button
                    label={recording ? 'Stop & send' : 'Record audio'}
                    icon={recording ? 'stop' : 'mic'}
                    variant={recording ? 'destructive' : 'secondary'}
                    size="sm"
                    disabled={voiceUploading || !online || dictating}
                    onPress={() => void handleToggleNativeRecord()}
                  />
                )}
                {speechSupported && (
                  <Button
                    label={dictating ? 'Stop dictating' : 'Dictate text'}
                    icon={dictating ? 'stop' : 'mic'}
                    variant={dictating ? 'destructive' : 'secondary'}
                    size="sm"
                    disabled={voiceUploading || recording}
                    onPress={() => void handleToggleDictate()}
                  />
                )}
                <Button
                  label="Attach audio file"
                  icon="upload"
                  variant="secondary"
                  size="sm"
                  loading={voiceUploading}
                  disabled={!audioFileSupported || !online || recording}
                  onPress={() => void handleAttachAudioFile()}
                />
              </View>
              {!nativeRecorderSupported && (
                <Text variant="caption" color="muted">
                  Microphone recording is unavailable in this build. Attach an existing audio clip or type a comment below.
                </Text>
              )}
              {voiceError != null && (
                <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
                  {voiceError}
                </Text>
              )}
            </View>
          )}

          <View style={styles.composerRow}>
            {canAttach && (
              <IconButton
                icon="mic"
                label={voiceTrayOpen ? 'Hide voice note controls' : 'Add a voice comment'}
                active={voiceTrayOpen || recording}
                color={recording ? tokens.semanticDanger : voiceTrayOpen ? tokens.brandPrimary : tokens.textSecondary}
                onPress={() => setVoiceTrayOpen(v => !v)}
              />
            )}
            <View style={styles.flex}>
              <TextField
                value={text}
                onChangeText={onChangeText}
                onSelectionChange={e => setCursor(e.nativeEvent.selection.end)}
                onBlur={stopTyping}
                placeholder={online ? 'Write a comment (@ to mention)…' : 'Offline: queued for later…'}
                multiline
                maxLength={10000}
                error={sendError}
                accessibilityLabel="Comment"
              />
            </View>
            <Button
              label={online ? 'Post' : 'Queue'}
              size="md"
              loading={sending}
              disabled={text.trim() === '' || voiceUploading}
              onPress={() => void send()}
              accessibilityLabel={online ? 'Post comment' : 'Queue comment'}
            />
          </View>
        </View>
      ) : (
        <View style={[styles.composerDock, {backgroundColor: tokens.surface, borderTopColor: tokens.hairline, paddingBottom: Math.max(insets.bottom, spacing.sm)}]}>
          <Text variant="bodySm" color="muted">
            You don’t have permission to comment on this task.
          </Text>
        </View>
      )}

      {notice != null && <Toast message={notice} />}
      <ConfirmActionSheet
        visible={confirmDeleteId != null}
        title="Delete comment?"
        summary="This cannot be undone."
        confirmLabel="Delete"
        destructive
        busy={confirmDeleteId != null && busyComment === confirmDeleteId}
        onClose={() => setConfirmDeleteId(null)}
        onConfirm={() => {
          if (confirmDeleteId == null) {
            return;
          }
          const targetId = confirmDeleteId;
          setConfirmDeleteId(null);
          void executeRemove(targetId);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function CommentItem({
  comment,
  names,
  me,
  canComment,
  canDelete,
  canModerateDelete = false,
  canDeleteOwn = false,
  busy,
  surfaceColor,
  onReply,
  onReact,
  onDelete,
  onTranscript,
  nested = false,
}: {
  comment: TaskComment;
  names: ReadonlyMap<string, string>;
  me: string;
  canComment: boolean;
  canDelete: boolean;
  canModerateDelete?: boolean;
  canDeleteOwn?: boolean;
  busy: boolean;
  surfaceColor: string;
  onReply?: (() => void) | undefined;
  onReact: (emoji: string) => void;
  onDelete: (commentId: string) => void;
  /** Retry or correct a voice note transcript (author only; the server enforces it too). */
  onTranscript?: TranscriptAction | undefined;
  nested?: boolean;
}): React.JSX.Element {
  const tokens = useTheme();
  const segments = renderMentions(comment.content, names);
  const counts = new Map<string, {n: number; mine: boolean}>();
  for (const r of comment.reactions ?? []) {
    const cur = counts.get(r.emoji) ?? {n: 0, mine: false};
    counts.set(r.emoji, {n: cur.n + 1, mine: cur.mine || r.userId === me});
  }
  const author = comment.author?.displayName ?? 'Member';
  const when = new Date(comment.createdAt);
  const replies = comment.replies ?? [];
  const hasVoice = comment.voiceAttachmentId != null && comment.voiceAttachmentId !== '';
  const hasBody = comment.content.trim() !== '';

  return (
    <View
      style={[
        styles.comment,
        {backgroundColor: nested ? tokens.surfaceElevated : surfaceColor},
        nested && [styles.nestedComment, {borderLeftColor: tokens.borderStrong}],
      ]}
      accessible={false}
    >
      <View style={styles.commentHead}>
        <Avatar name={author} url={comment.author?.avatarUrl} size="sm" />
        <View style={styles.flex}>
          <Text variant="labelSm" numberOfLines={1}>
            {author}
          </Text>
          <Text variant="caption" color="muted">
            {Number.isNaN(when.getTime()) ? '' : when.toLocaleString()}
          </Text>
        </View>
      </View>

      {hasVoice && (
        <VoiceNoteBubble
          attachmentId={comment.voiceAttachmentId as string}
          durationSeconds={comment.voiceDurationSeconds ?? null}
          transcript={comment.transcript ?? null}
          transcriptStatus={comment.transcriptStatus ?? null}
          edited={comment.transcriptEditedAt != null}
          onTranscript={me !== '' && comment.authorId === me && onTranscript ? (a, text) => onTranscript(comment.id, a, text) : undefined}
        />
      )}

      {hasBody && (
        <Text variant="bodyMd">
          {segments.map((s, i) => (
            <Text key={i} variant="bodyMd" color={s.kind === 'mention' ? 'brand' : 'primary'}>
              {s.text}
            </Text>
          ))}
        </Text>
      )}

      <View style={styles.reactions}>
        {REACTIONS.map(r => {
          const c = counts.get(r.emoji);
          return (
            <Pressable
              key={r.emoji}
              disabled={busy}
              onPress={() => onReact(r.emoji)}
              accessibilityRole="button"
              accessibilityState={{selected: c?.mine === true, disabled: busy}}
              accessibilityLabel={`${c?.mine === true ? 'Remove' : 'Add'} ${r.name} reaction${c != null ? `, ${c.n} so far` : ''}`}
              style={[
                styles.reaction,
                {
                  backgroundColor: c?.mine === true ? tokens.brandSubtle : tokens.surfaceTertiary,
                  borderColor: c?.mine === true ? tokens.brandPrimary : 'transparent',
                },
              ]}
            >
              <Text variant="caption">{c != null ? `${r.emoji} ${c.n}` : r.emoji}</Text>
            </Pressable>
          );
        })}
        {canComment && onReply != null && !nested && (
          <Pressable onPress={onReply} disabled={busy} accessibilityRole="button" accessibilityLabel={`Reply to ${author}`} style={styles.reaction}>
            <Text variant="caption" color="secondary">
              Reply
            </Text>
          </Pressable>
        )}
        {canDelete && (
          <Pressable onPress={() => onDelete(comment.id)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Delete comment by ${author}`} style={styles.reaction}>
            <Text variant="caption" color="danger">
              Delete
            </Text>
          </Pressable>
        )}
      </View>

      {!nested && replies.length > 0 && (
        <View style={styles.repliesWrap}>
          {replies.map(rep => (
            <CommentItem
              key={rep.id}
              comment={rep}
              names={names}
              me={me}
              canComment={false}
              canDelete={canModerateDelete || (me !== '' && rep.authorId === me && canDeleteOwn)}
              canModerateDelete={canModerateDelete}
              canDeleteOwn={canDeleteOwn}
              busy={busy}
              surfaceColor={surfaceColor}
              onReact={onReact}
              onDelete={onDelete}
              nested
            />
          ))}
        </View>
      )}
    </View>
  );
}

type TranscriptAction = (commentId: string, action: 'retry' | 'edit', text?: string) => Promise<void>;

function VoiceNoteBubble({
  attachmentId,
  durationSeconds,
  transcript,
  transcriptStatus,
  edited = false,
  onTranscript,
}: {
  attachmentId: string;
  durationSeconds: number | null;
  transcript: string | null;
  transcriptStatus: string | null;
  edited?: boolean;
  /** Present only for the person who recorded the note. */
  onTranscript?: ((action: 'retry' | 'edit', text?: string) => Promise<void>) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(transcript ?? '');
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const run = async (action: 'retry' | 'edit', text?: string): Promise<void> => {
    if (onTranscript == null || working) return;
    setWorking(true);
    setActionError(null);
    try {
      await onTranscript(action, text);
      setEditing(false);
    } catch (e) {
      setActionError(e instanceof Error && e.message !== '' ? e.message : 'That did not work. Try again.');
    } finally {
      setWorking(false);
    }
  };
  const [snap, setSnap] = useState<PlaybackSnapshot>({
    status: getAudioPlayer().isSupported() ? 'idle' : 'unavailable',
    positionSeconds: 0,
    durationSeconds: durationSeconds ?? 0,
  });
  const [showTranscript, setShowTranscript] = useState(transcriptStatus === 'DONE' && transcript != null && transcript.trim() !== '');
  const sessionRef = useRef<AudioPlayerSession | null>(null);

  useEffect(() => {
    return () => {
      sessionRef.current?.dispose();
      sessionRef.current = null;
    };
  }, [attachmentId]);

  const togglePlay = (): void => {
    if (snap.status === 'playing') {
      void sessionRef.current?.pause();
      return;
    }
    if (sessionRef.current == null) {
      sessionRef.current = getAudioPlayer().createSession(attachmentId, durationSeconds, setSnap);
    }
    void sessionRef.current.play();
  };

  const totalSec = snap.durationSeconds > 0 ? snap.durationSeconds : durationSeconds ?? 0;
  const ratio = totalSec > 0 ? Math.min(1, Math.max(0, snap.positionSeconds / totalSec)) : 0;
  const statusTag =
    transcriptStatus === 'PROCESSING'
      ? ({label: 'Transcribing…', semantic: 'info' as const})
      : transcriptStatus === 'DONE'
      ? ({label: edited ? 'Transcript edited' : 'Transcribed', semantic: 'success' as const})
      : transcriptStatus === 'FAILED'
        ? ({label: 'Transcript failed', semantic: 'danger' as const})
        : transcriptStatus === 'UNAVAILABLE'
          ? ({label: 'Transcript off', semantic: 'neutral' as const})
          : null;

  return (
    <View style={[styles.voiceCard, {backgroundColor: tokens.surface}]}>
      <View style={styles.voiceTopRow}>
        {snap.status === 'loading' ? (
          <View style={styles.playBtn}>
            <ActivityIndicator color={tokens.brandPrimary} />
          </View>
        ) : (
          <IconButton
            icon={snap.status === 'playing' ? 'pause' : 'play'}
            label={snap.status === 'playing' ? 'Pause voice note' : 'Play voice note'}
            color={snap.status === 'unavailable' ? tokens.textMuted : tokens.brandPrimary}
            onPress={togglePlay}
          />
        )}
        <View style={styles.flex}>
          <View style={styles.voiceMetaRow}>
            <Icon name="volume" size={14} color={tokens.textSecondary} />
            <Text variant="labelSm">Voice note</Text>
            <Text variant="monoSm" color="muted">
              {snap.status === 'playing' || snap.status === 'paused'
                ? `${formatDuration(snap.positionSeconds)} / ${formatDuration(totalSec)}`
                : totalSec > 0
                  ? formatDuration(totalSec)
                  : '--:--'}
            </Text>
          </View>
          <View style={[styles.voiceTrack, {backgroundColor: tokens.chartTrack}]}>
            <View style={[styles.voiceFill, {backgroundColor: tokens.brandPrimary, width: `${Math.round(ratio * 100)}%`}]} />
          </View>
        </View>
      </View>

      {snap.errorMessage != null && (
        <View style={styles.voiceErrorRow}>
          <Text variant="caption" color={snap.status === 'unavailable' ? 'muted' : 'danger'} style={styles.flex}>
            {snap.errorMessage}
          </Text>
          {snap.status === 'error' && (
            <Button
              label="Retry"
              size="sm"
              variant="ghost"
              onPress={() => {
                sessionRef.current?.dispose();
                sessionRef.current = null;
                togglePlay();
              }}
            />
          )}
        </View>
      )}

      {(statusTag != null || (transcript != null && transcript.trim() !== '')) && (
        <View style={styles.transcriptMetaRow}>
          {statusTag != null && <StatusTag label={statusTag.label} semantic={statusTag.semantic} />}
          {transcript != null && transcript.trim() !== '' && (
            <Pressable
              onPress={() => setShowTranscript(v => !v)}
              accessibilityRole="button"
              accessibilityState={{expanded: showTranscript}}
              style={styles.transcriptToggle}
            >
              <Text variant="caption" color="brand">
                {showTranscript ? 'Hide transcript' : 'Show transcript'}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {showTranscript && !editing && transcript != null && transcript.trim() !== '' && (
        <Text variant="bodySm" color="secondary" selectable>
          {transcript}
        </Text>
      )}

      {onTranscript != null && (transcriptStatus === 'FAILED' || transcriptStatus === 'UNAVAILABLE') && (
        <Button label={working ? 'Trying again…' : 'Try transcribing again'} size="sm" variant="ghost" disabled={working} onPress={() => void run('retry')} />
      )}
      {onTranscript != null && transcriptStatus === 'DONE' && !editing && (
        <Button label="Edit transcript" size="sm" variant="ghost" onPress={() => { setDraft(transcript ?? ''); setEditing(true); }} />
      )}
      {editing && (
        <View>
          <TextField label="Transcript" value={draft} onChangeText={setDraft} multiline maxLength={20000} />
          <View style={styles.transcriptMetaRow}>
            <Button label={working ? 'Saving…' : 'Save'} size="sm" disabled={working || draft.trim() === ''} onPress={() => void run('edit', draft.trim())} />
            <Button label="Cancel" size="sm" variant="ghost" disabled={working} onPress={() => setEditing(false)} />
          </View>
        </View>
      )}
      {actionError != null && (
        <Text variant="caption" color="danger">
          {actionError}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  listContent: {padding: spacing.base, gap: spacing.sm, paddingBottom: spacing.lg},
  footerItems: {gap: spacing.sm, marginTop: spacing.xs},
  comment: {padding: spacing.md, borderRadius: radius.lg, gap: spacing.xs},
  nestedComment: {borderLeftWidth: 2, borderRadius: radius.md},
  repliesWrap: {marginTop: spacing.xs, gap: spacing.xs, paddingLeft: spacing.sm},
  commentHead: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  reactions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs},
  reaction: {
    minHeight: sizes.touch,
    minWidth: sizes.touch,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerDock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.base,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  composerRow: {flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xs},
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    borderRadius: radius.md,
  },
  suggest: {borderRadius: radius.md, overflow: 'hidden'},
  suggestRow: {minHeight: 44, paddingHorizontal: spacing.md, justifyContent: 'center'},
  voiceTray: {padding: spacing.md, borderRadius: radius.lg, gap: spacing.xs},
  voiceTrayHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  transcribeToggle: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  voiceTrayActions: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  voiceCard: {padding: spacing.sm, borderRadius: radius.md, gap: spacing.xs},
  voiceTopRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  playBtn: {width: 48, height: 48, alignItems: 'center', justifyContent: 'center'},
  voiceMetaRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs},
  voiceTrack: {height: 4, borderRadius: 2, overflow: 'hidden', marginTop: spacing.xs},
  voiceFill: {height: 4},
  voiceErrorRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  transcriptMetaRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs},
  transcriptToggle: {minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs},
});
