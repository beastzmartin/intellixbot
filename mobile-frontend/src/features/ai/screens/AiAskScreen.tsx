/**
 * Ask about my work — Mobile Part 13 (A4/A6).
 *
 * Native conversation over POST /workspaces/{id}/ai/ask. The server answers from read-only lookups it runs as
 * the person asking (so answers only cover what they may see), refuses to change anything, and stores no
 * prompt or answer text. History therefore lives on this device only, per account and workspace
 * (aiConversationStore), and is wiped on sign-out.
 *
 * Honest limits, stated in the UI:
 *  - no streaming (the endpoint returns one answer); Stop stops waiting, the server may still finish and
 *    count the request;
 *  - no attachments and no record links (the endpoint takes text only and returns lookup names, not ids);
 *  - every answer is advisory; figures come from lookups, not from the model.
 */

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, FlatList, KeyboardAvoidingView, Platform, Share, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {useScopedQuery} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {IconButton} from '../../../design/components/IconButton';
import {ListGroup, ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Sheet} from '../../../design/components/Sheet';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import {useScope} from '../../workspaces';
import {fetchWorkspaceAiOverview, runWorkspaceAsk, transcribeWorkspaceAudio} from '../api/aiApi';
import {VoiceCaptureBar} from '../components/VoiceCaptureBar';
import {
  deleteAllConversations,
  deleteConversation,
  loadConversations,
  makeMessage,
  newConversation,
  renameConversation,
  saveConversation,
  searchConversations,
  RETENTION_DAYS,
  type AiConversation,
  type AiConversationMessage,
} from '../services/aiConversationStore';
import {aiErrorView} from '../services/aiErrors';

/** AskDto @MaxLength(2_000). */
export const ASK_MAX_CHARS = 2000;

export const SUGGESTED_QUESTIONS: ReadonlyArray<string> = [
  'What is due today and tomorrow?',
  'Which of my tasks are overdue?',
  'How was my attendance this month?',
  'How far along are my projects?',
];

/** Read-only lookups the server can run (ai-assistant-tools.service.ts). */
const LOOKUP_LABEL: Record<string, string> = {
  list_my_tasks: 'your tasks',
  upcoming_deadlines: 'upcoming deadlines',
  find_task_status: 'task status',
  my_attendance: 'your attendance',
  project_progress: 'project progress',
  report_metrics: 'report figures',
};
const lookupLabel = (name: string): string => LOOKUP_LABEL[name] ?? name.replace(/[_.]/g, ' ');

export function AiAskScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const online = useIsOnline();
  const canUse = useCapability('ai.use', scope) === 'allowed';

  const overview = useScopedQuery({
    scope,
    key: ['ai', 'overview'],
    enabled: canUse,
    load: useCallback((signal: AbortSignal) => fetchWorkspaceAiOverview(scope, signal), [scope]),
  });

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [active, setActive] = useState<AiConversation | null>(null);
  const [input, setInput] = useState('');
  const [editingFrom, setEditingFrom] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<FlatList<AiConversationMessage>>(null);

  // Reload on every identity / workspace change; an open conversation never crosses workspaces.
  useEffect(() => {
    let live = true;
    abortRef.current?.abort();
    setActive(null);
    setInput('');
    setEditingFrom(null);
    setPending(false);
    void loadConversations(scope).then(list => {
      if (live) {
        setConversations(list);
      }
    });
    return () => {
      live = false;
    };
  }, [scope]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const persist = useCallback(
    async (c: AiConversation) => {
      await saveConversation(scope, c);
      setConversations(await loadConversations(scope));
    },
    [scope],
  );

  const ask = useCallback(
    async (question: string, base: AiConversation | null, truncateFromId: string | null) => {
      const q = question.trim();
      if (q === '' || pending) {
        return;
      }
      let convo = base ?? newConversation(scope, q);
      if (truncateFromId != null) {
        const idx = convo.messages.findIndex(m => m.id === truncateFromId);
        if (idx >= 0) {
          convo = {...convo, messages: convo.messages.slice(0, idx)};
        }
      }
      convo = {...convo, messages: [...convo.messages, makeMessage('user', q)]};
      setActive(convo);
      setInput('');
      setEditingFrom(null);
      setPending(true);
      void persist(convo);

      const controller = new AbortController();
      abortRef.current = controller;
      const write = await runWorkspaceAsk(scope, q, controller.signal).catch(() => null);
      abortRef.current = null;
      setPending(false);

      if (write != null && !write.stillCurrent) {
        return; // workspace changed while waiting: the answer belongs to the old workspace
      }
      let reply: AiConversationMessage;
      if (controller.signal.aborted) {
        reply = makeMessage('assistant', '', {
          error: 'Stopped. The server may still finish this request and count it toward AI usage.',
        });
      } else if (write == null) {
        reply = makeMessage('assistant', '', {error: aiErrorView(null).message});
      } else if (write.result.ok) {
        const d = write.result.data;
        reply = makeMessage('assistant', d.answer, {
          requestId: d.meta?.requestId,
          model: d.meta?.model ?? null,
          lookups: d.lookups,
        });
      } else {
        reply = makeMessage('assistant', '', {error: aiErrorView(write.result.problem).message});
      }
      const done = {...convo, messages: [...convo.messages, reply]};
      setActive(done);
      void persist(done);
    },
    [pending, persist, scope],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const regenerate = useCallback(() => {
    if (active == null) {
      return;
    }
    const lastUser = [...active.messages].reverse().find(m => m.role === 'user');
    if (lastUser != null) {
      void ask(lastUser.text, active, lastUser.id);
    }
  }, [active, ask]);

  const share = useCallback(async (text: string) => {
    await Share.share({message: text}).catch(() => undefined);
  }, []);

  if (!canUse) {
    return <ScreenState kind="denied" message="Your role does not include AI in this workspace." />;
  }

  const aiAvailable = overview.data?.available !== false;
  const lastIsAssistant = active?.messages[active.messages.length - 1]?.role === 'assistant';
  const tooLong = input.trim().length > ASK_MAX_CHARS;
  const canSend = online && aiAvailable && !pending && input.trim() !== '' && !tooLong;

  return (
    <KeyboardAvoidingView
      style={[styles.flex, {backgroundColor: tokens.canvas}]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={92}
    >
      <View style={[styles.contextBar, {borderBottomColor: tokens.hairline}]}>
        <View style={styles.contextText}>
          <Text variant="labelMd" numberOfLines={1}>
            {active?.title ?? 'New question'}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={1}>
            {`Workspace: ${scope.workspaceName} · only what you can see`}
          </Text>
        </View>
        <IconButton icon="clock" label="Conversation history" onPress={() => setHistoryOpen(true)} />
        <IconButton
          icon="plus"
          label="New conversation"
          onPress={() => {
            stop();
            setActive(null);
            setInput('');
            setEditingFrom(null);
          }}
        />
      </View>

      {!aiAvailable && (
        <View style={[styles.banner, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="bodySm">{overview.data?.reason ?? 'AI is not available for this workspace right now.'}</Text>
        </View>
      )}
      {!online && (
        <View style={[styles.banner, {backgroundColor: tokens.surfaceTertiary}]}>
          <Text variant="bodySm">You are offline. You can read past conversations; questions need a connection.</Text>
        </View>
      )}

      <FlatList
        ref={listRef}
        style={styles.flex}
        contentContainerStyle={styles.listContent}
        data={active?.messages ?? []}
        keyExtractor={m => m.id}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => listRef.current?.scrollToEnd({animated: true})}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text variant="headingSm">Ask about your work</Text>
            <Text variant="bodySm" color="secondary">
              Answers come from read-only lookups of what you can see in this workspace. The assistant cannot change, create or approve anything.
            </Text>
            <View style={styles.chips}>
              {SUGGESTED_QUESTIONS.map(q => (
                <Chip key={q} label={q} onPress={() => setInput(q)} />
              ))}
            </View>
          </View>
        }
        renderItem={({item, index}) => (
          <MessageBubble
            message={item}
            isLast={index === (active?.messages.length ?? 0) - 1}
            busy={pending}
            onEdit={
              item.role === 'user'
                ? () => {
                    setInput(item.text);
                    setEditingFrom(item.id);
                  }
                : undefined
            }
            onShare={item.role === 'assistant' && item.text !== '' ? () => void share(item.text) : undefined}
            onRegenerate={item.role === 'assistant' && lastIsAssistant && index === (active?.messages.length ?? 0) - 1 ? regenerate : undefined}
          />
        )}
        ListFooterComponent={
          pending ? (
            <View style={styles.thinking} accessibilityLiveRegion="polite">
              <Text variant="bodySm" color="secondary">
                Looking through your work…
              </Text>
              <Button label="Stop" variant="secondary" size="sm" icon="stop" onPress={stop} />
            </View>
          ) : null
        }
      />

      <View style={[styles.composer, {borderTopColor: tokens.hairline, backgroundColor: tokens.surface}]}>
        {editingFrom != null && (
          <View style={styles.rowBetween}>
            <Text variant="caption" color="secondary">
              Editing a question replaces the answers after it.
            </Text>
            <Button
              label="Cancel"
              variant="ghost"
              size="sm"
              onPress={() => {
                setEditingFrom(null);
                setInput('');
              }}
            />
          </View>
        )}
        {voiceOpen && (
          <VoiceCaptureBar
            scope={scope}
            limits={{
              maxAudioBytes: overview.data?.limits?.maxAudioBytes ?? 25 * 1024 * 1024,
              maxAudioSeconds: overview.data?.limits?.maxAudioSeconds ?? 300,
            }}
            disabled={!online || !aiAvailable || pending}
            transcribeOverride={async (s, audio, language) => {
              const w = await transcribeWorkspaceAudio(s, audio, language);
              if (!w.stillCurrent) {
                return {ok: false, error: 'Workspace changed during transcription.'};
              }
              return w.result.ok ? {ok: true, text: w.result.data.text} : {ok: false, error: aiErrorView(w.result.problem).message};
            }}
            onTranscribed={text => {
              // The transcript is shown in the box for review before anything is sent.
              setInput(prev => (prev.trim() === '' ? text : `${prev.trim()} ${text}`));
              setVoiceOpen(false);
            }}
          />
        )}
        <TextField
          value={input}
          onChangeText={setInput}
          placeholder="Ask about tasks, deadlines, approvals…"
          multiline
          accessibilityLabel="Question"
          error={tooLong ? `Keep it under ${ASK_MAX_CHARS} characters.` : null}
        />
        <View style={styles.rowBetween}>
          <IconButton icon="mic" label={voiceOpen ? 'Hide voice input' : 'Speak your question'} onPress={() => setVoiceOpen(v => !v)} />
          {pending ? (
            <Button label="Stop" variant="secondary" icon="stop" onPress={stop} />
          ) : (
            <Button label={editingFrom != null ? 'Ask again' : 'Ask'} disabled={!canSend} onPress={() => void ask(input, active, editingFrom)} />
          )}
        </View>
        <Text variant="caption" color="muted">
          Answers are advisory. History stays on this device for {RETENTION_DAYS} days and is cleared when you sign out. Each question counts toward AI usage.
        </Text>
      </View>

      {historyOpen && (
        <HistorySheet
          conversations={conversations}
          activeId={active?.id ?? null}
          onClose={() => setHistoryOpen(false)}
          onOpen={c => {
            stop();
            setActive(c);
            setHistoryOpen(false);
          }}
          onRename={async (id, title) => {
            await renameConversation(scope, id, title);
            const list = await loadConversations(scope);
            setConversations(list);
            setActive(a => (a?.id === id ? (list.find(c => c.id === id) ?? a) : a));
          }}
          onDelete={async id => {
            await deleteConversation(scope, id);
            setConversations(await loadConversations(scope));
            setActive(a => (a?.id === id ? null : a));
          }}
          onDeleteAll={async () => {
            await deleteAllConversations(scope);
            setConversations([]);
            setActive(null);
          }}
        />
      )}
    </KeyboardAvoidingView>
  );
}

function MessageBubble({
  message,
  isLast,
  busy,
  onEdit,
  onShare,
  onRegenerate,
}: {
  message: AiConversationMessage;
  isLast: boolean;
  busy: boolean;
  onEdit?: (() => void) | undefined;
  onShare?: (() => void) | undefined;
  onRegenerate?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const mine = message.role === 'user';
  return (
    <View style={[styles.bubbleWrap, mine ? styles.mine : styles.theirs]}>
      <View
        style={[
          styles.bubble,
          {backgroundColor: mine ? tokens.surfaceTertiary : tokens.surfaceSecondary},
          message.error != null && {backgroundColor: tokens.semanticWarningSurface},
        ]}
        accessibilityLabel={mine ? `You asked: ${message.text}` : message.error ?? `Answer: ${message.text}`}
      >
        {!mine && message.error == null && <StatusTag label="AI · advisory" semantic="info" />}
        <Text variant="bodyMd" selectable>
          {message.error ?? message.text}
        </Text>
        {!mine && message.lookups != null && message.lookups.length > 0 && (
          <Text variant="caption" color="secondary">
            {`Looked up: ${message.lookups.map(l => (l.status === 'OK' ? lookupLabel(l.name) : `${lookupLabel(l.name)} (${l.status.toLowerCase()})`)).join(', ')}`}
          </Text>
        )}
        {!mine && message.lookups != null && message.lookups.length === 0 && message.error == null && (
          <Text variant="caption" color="secondary">
            No lookups were run, so this answer contains no workspace figures.
          </Text>
        )}
        {!mine && message.requestId != null && message.requestId !== '' && (
          <Text variant="caption" color="muted" selectable>
            {`Ref ${message.requestId.slice(0, 12)} · ${new Date(message.at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}`}
          </Text>
        )}
      </View>
      <View style={[styles.bubbleActions, mine && styles.actionsMine]}>
        {onEdit != null && !busy && <IconButton icon="edit" label="Edit question" onPress={onEdit} />}
        {onShare != null && <IconButton icon="share" label="Copy or share answer" onPress={onShare} />}
        {onRegenerate != null && isLast && !busy && <IconButton icon="refresh" label="Ask again" onPress={onRegenerate} />}
      </View>
    </View>
  );
}

function HistorySheet({
  conversations,
  activeId,
  onClose,
  onOpen,
  onRename,
  onDelete,
  onDeleteAll,
}: {
  conversations: ReadonlyArray<AiConversation>;
  activeId: string | null;
  onClose: () => void;
  onOpen: (c: AiConversation) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDeleteAll: () => Promise<void>;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<AiConversation | null>(null);
  const [title, setTitle] = useState('');
  const shown = useMemo(() => searchConversations(conversations, query), [conversations, query]);

  return (
    <Sheet title="Conversations" subtitle={`On this device, this workspace · kept ${RETENTION_DAYS} days`} onClose={onClose}>
      <View style={styles.sheetBody}>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search conversations" accessibilityLabel="Search conversations" />
        {renaming != null && (
          <View style={styles.renameRow}>
            <TextField label="Name" value={title} onChangeText={setTitle} autoFocus />
            <View style={styles.rowBetween}>
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setRenaming(null)} />
              <Button
                label="Save name"
                size="sm"
                disabled={title.trim() === ''}
                onPress={() => {
                  void onRename(renaming.id, title).then(() => setRenaming(null));
                }}
              />
            </View>
          </View>
        )}
        {shown.length === 0 ? (
          <ScreenState kind={query !== '' ? 'empty-search' : 'empty'} message={query !== '' ? 'No conversation matches.' : 'No conversations yet.'} />
        ) : (
          <ListGroup>
            {shown.map(c => (
              <ListRow
                key={c.id}
                title={c.title}
                subtitle={`${c.messages.filter(m => m.role === 'user').length} questions · ${new Date(c.updatedAt).toLocaleDateString([], {dateStyle: 'medium'})}`}
                meta={c.id === activeId ? 'Open' : undefined}
                onPress={() => onOpen(c)}
                trailing={
                  <View style={styles.rowActions}>
                    <IconButton
                      icon="edit"
                      label={`Rename ${c.title}`}
                      onPress={() => {
                        setRenaming(c);
                        setTitle(c.title);
                      }}
                    />
                    <IconButton
                      icon="trash"
                      label={`Delete ${c.title}`}
                      onPress={() =>
                        Alert.alert('Delete conversation?', 'It is removed from this device. This cannot be undone.', [
                          {text: 'Cancel', style: 'cancel'},
                          {text: 'Delete', style: 'destructive', onPress: () => void onDelete(c.id)},
                        ])
                      }
                    />
                  </View>
                }
              />
            ))}
          </ListGroup>
        )}
        {conversations.length > 0 && (
          <Button
            label="Delete all conversations"
            variant="destructive"
            onPress={() =>
              Alert.alert('Delete all conversations?', 'Every conversation in this workspace is removed from this device. This cannot be undone.', [
                {text: 'Cancel', style: 'cancel'},
                {text: 'Delete all', style: 'destructive', onPress: () => void onDeleteAll()},
              ])
            }
          />
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  contextBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  contextText: {flex: 1, gap: 2},
  banner: {marginHorizontal: spacing.base, marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.md},
  listContent: {
    padding: spacing.base,
    gap: spacing.md,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
    flexGrow: 1,
  },
  empty: {gap: spacing.sm, paddingVertical: spacing.lg},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs},
  bubbleWrap: {maxWidth: '88%', gap: 2},
  mine: {alignSelf: 'flex-end'},
  theirs: {alignSelf: 'flex-start'},
  bubble: {borderRadius: radius.md, padding: spacing.md, gap: spacing.xs},
  bubbleActions: {flexDirection: 'row', gap: spacing.xs},
  actionsMine: {justifyContent: 'flex-end'},
  thinking: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.sm},
  composer: {
    padding: spacing.base,
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  rowBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center'},
  rowActions: {flexDirection: 'row'},
  sheetBody: {padding: spacing.base, gap: spacing.md},
  renameRow: {gap: spacing.sm},
});
