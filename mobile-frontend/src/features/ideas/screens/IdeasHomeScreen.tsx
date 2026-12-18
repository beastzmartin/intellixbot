/**
 * Ideas workspace: a compact, searchable list of what the server lets this
 * person see in the active workspace, with quick capture one tap away.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {ScopedWriteResult} from '../../../api/scoped';
import {ChipGroup as Chips, Notice, TextAction} from '../../../components/Notice';
import {RecordCard, RecordCardTitle} from '../../../components/RecordCard';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {FloatingActionButton} from '../../../design/components/FloatingActionButton';
import {Icon} from '../../../design/components/Icon';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonList} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, sizes, spacing, useTheme} from '../../../design/theme';
import {useIsOnline} from '../../../infrastructure/offline/useConnectivity';
import type {IdeasStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {toggleIdeaFollow, toggleIdeaVote} from '../api/ideasApi';
import {ideasChanged} from '../bus';
import {QuickIdeaCaptureSheet} from '../components/QuickIdeaCaptureSheet';
import {useIdeasInbox} from '../hooks/useIdeas';
import {
  CONVERSION_STATE,
  IDEA_VIEWS,
  ideaDestinationLabel,
  ideaFilterCount,
  ideaSpaceLabel,
  NO_IDEA_FILTERS,
  reviewMeta,
  stageName,
  type IdeaFilters,
} from '../logic';
import type {OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaItem, IdeaMeta} from '../types';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeasHome'>;

function buildIdeaOverflowItems({
  idea,
  isOnline,
  canPromote,
  onVote,
  onFollow,
  onConvert,
  onOpenTask,
}: {
  idea: IdeaItem;
  isOnline: boolean;
  canPromote: boolean;
  onVote: (idea: IdeaItem) => void;
  onFollow: (idea: IdeaItem) => void;
  onConvert: (idea: IdeaItem) => void;
  onOpenTask: (taskId: string) => void;
}): ActionMenuItem[] {
  const items: ActionMenuItem[] = [];
  if (isOnline && idea.capabilities?.vote === true) {
    items.push({
      key: 'vote',
      label: idea.voted ? 'Remove vote' : 'Vote for idea',
      icon: 'chevron-up',
      selected: idea.voted,
      onPress: () => onVote(idea),
    });
  }
  const hasAnyEngagementCap = idea.capabilities == null || Object.values(idea.capabilities).some(Boolean);
  if (isOnline && hasAnyEngagementCap) {
    items.push({
      key: 'follow',
      label: idea.following ? 'Unfollow idea' : 'Follow idea',
      icon: 'bell',
      selected: idea.following,
      onPress: () => onFollow(idea),
    });
  }
  const targetTaskId = idea.linkedTask?.id ?? idea.linkedTaskId;
  if (targetTaskId != null && idea.linkedTask?.removed !== true) {
    items.push({
      key: 'open-task',
      label: 'Open converted task',
      icon: 'external-link',
      onPress: () => onOpenTask(targetTaskId),
    });
  } else if (targetTaskId == null && canPromote && idea.capabilities?.promote === true) {
    items.push({
      key: 'convert',
      label: 'Convert to task',
      icon: 'sparkles',
      onPress: () => onConvert(idea),
    });
  }
  return items;
}

function IdeaRow({
  idea,
  meta,
  hasOverflow,
  onPress,
  onOverflow,
  onOpenTask,
}: {
  idea: IdeaItem;
  meta: IdeaMeta | null;
  hasOverflow: boolean;
  onPress: () => void;
  onOverflow: () => void;
  onOpenTask: (taskId: string) => void;
}): React.JSX.Element {
  const tokens = useTheme();
  const review = idea.linkedTaskId != null ? {label: 'Converted', tone: 'success' as const} : reviewMeta(idea.reviewStatus);
  const excerpt = (idea.excerpt ?? '').trim() || (idea.description ?? '').trim();
  const spaceAndStage = [ideaSpaceLabel(idea), stageName(idea, meta)].filter(Boolean).join(' · ');

  const votes = idea.voteCount ?? 0;
  const discussion = (idea.commentCount ?? 0) + (idea.suggestionCount ?? 0);
  const needsReview = idea.capabilities?.review === true && idea.reviewStatus === 'PENDING';
  const conversionNote =
    idea.linkedTask?.removed === true
      ? 'Converted task removed'
      : idea.linkedTaskId == null && idea.conversionState != null && idea.conversionState !== 'NONE'
        ? CONVERSION_STATE[idea.conversionState] ?? idea.conversionState
        : null;
  const hasSignals = votes > 0 || discussion > 0 || needsReview || conversionNote != null;

  const destinationLabel = ideaDestinationLabel(idea.linkedTask, idea.linkedTaskId);
  const targetTaskId = idea.linkedTask?.id ?? idea.linkedTaskId;
  const showDestinationLink = targetTaskId != null && idea.linkedTask?.removed !== true && destinationLabel != null;

  const accentColor =
    idea.linkedTaskId != null || review?.tone === 'success'
      ? tokens.semanticSuccess
      : review?.tone === 'warning'
        ? tokens.semanticWarning
        : review?.tone === 'danger'
          ? tokens.semanticDanger
          : needsReview
            ? tokens.brandFill
            : undefined;

  return (
    <RecordCard
      onPress={onPress}
      accentColor={accentColor}
      onOverflow={hasOverflow ? onOverflow : undefined}
      overflowLabel={`More actions for ${idea.title}`}
      accessibilityLabel={[idea.title, excerpt || null, spaceAndStage, review?.label, votes > 0 ? `${votes} votes` : null, discussion > 0 ? `${discussion} comments` : null].filter(Boolean).join(', ')}
      footer={
        showDestinationLink ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={destinationLabel}
            onPress={() => onOpenTask(targetTaskId)}
            style={({pressed}) => [
              styles.destinationLink,
              {
                backgroundColor: pressed ? tokens.surfacePressed : tokens.surfaceTertiary,
                borderColor: tokens.hairline,
              },
            ]}
          >
            <Icon name="external-link" size={14} color={tokens.brandPrimary} />
            <Text variant="labelSm" color="brand" numberOfLines={1} style={styles.flex}>
              {destinationLabel}
            </Text>
            <Icon name="chevron-right" size={14} color={tokens.textMuted} />
          </Pressable>
        ) : undefined
      }
    >
      <View style={styles.titleRow}>
        <View style={styles.flex}>
          <RecordCardTitle numberOfLines={2}>{idea.title}</RecordCardTitle>
        </View>
        {review != null && <StatusTag label={review.label} semantic={review.tone} />}
      </View>

      {excerpt !== '' && (
        <Text variant="bodySm" color="secondary" numberOfLines={2}>
          {excerpt}
        </Text>
      )}

      {spaceAndStage !== '' && (
        <View style={styles.metaRow}>
          <Icon name="layers" size={14} color={tokens.textMuted} />
          <Text variant="caption" color="secondary" numberOfLines={1} style={styles.flex}>
            {spaceAndStage}
          </Text>
        </View>
      )}

      {hasSignals && (
        <View style={styles.signalRow}>
          {votes > 0 && (
            <View style={styles.signalItem}>
              <Icon name="chevron-up" size={14} color={idea.voted ? tokens.brandPrimary : tokens.textMuted} />
              <Text variant="caption" color={idea.voted ? 'brand' : 'secondary'}>
                {votes} {votes === 1 ? 'vote' : 'votes'}
              </Text>
            </View>
          )}
          {discussion > 0 && (
            <View style={styles.signalItem}>
              <Icon name="message" size={14} color={tokens.textMuted} />
              <Text variant="caption" color="secondary">
                {discussion} {discussion === 1 ? 'comment' : 'comments'}
              </Text>
            </View>
          )}
          {needsReview && (
            <View style={styles.signalItem}>
              <Icon name="clock" size={14} color={tokens.brandPrimary} />
              <Text variant="caption" color="brand">
                Needs your review
              </Text>
            </View>
          )}
          {conversionNote != null && (
            <View style={styles.signalItem}>
              <Icon
                name={idea.conversionState === 'FAILED' || idea.conversionState === 'BLOCKED' ? 'alert' : 'sparkles'}
                size={14}
                color={idea.conversionState === 'FAILED' || idea.conversionState === 'BLOCKED' ? tokens.semanticDanger : tokens.textMuted}
              />
              <Text variant="caption" color={idea.conversionState === 'FAILED' || idea.conversionState === 'BLOCKED' ? 'danger' : 'secondary'}>
                {conversionNote}
              </Text>
            </View>
          )}
        </View>
      )}
    </RecordCard>
  );
}

function FilterSheet({filters, meta, onApply, onClose}: {filters: IdeaFilters; meta: IdeaMeta | null; onApply: (f: IdeaFilters) => void; onClose: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const [f, setF] = useState(filters);
  const set = <K extends keyof IdeaFilters>(k: K) => (v: IdeaFilters[K]) => setF(prev => ({...prev, [k]: v}));
  const any = {value: '', label: 'Any'};
  return (
    <Sheet
      title="Filter and sort"
      onClose={onClose}
      footer={
        <View style={[styles.sheetFooter, {borderTopColor: tokens.hairline}]}>
          <Button label="Show ideas" size="lg" onPress={() => onApply(f)} />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <Chips label="Space" value={f.space} onChange={set('space')} options={[{value: 'ALL', label: 'All'}, {value: 'SKETCHPAD', label: 'Sketchpad'}, {value: 'OPEN', label: 'Open floor'}, {value: 'TEAM', label: 'Team room'}]} />
        <Chips label="Shelf" value={f.shelf} onChange={set('shelf')} options={[{value: '', label: 'Active'}, {value: 'archived', label: 'Archived'}, {value: 'rejected', label: 'Rejected'}]} />
        <Chips label="Sort" value={f.sort} onChange={set('sort')} options={[{value: '', label: 'Default'}, {value: 'recent', label: 'Recent activity'}, {value: 'created', label: 'Newest'}, {value: 'popular', label: 'Most voted'}, {value: 'discussed', label: 'Most discussed'}, {value: 'priority', label: 'Priority'}, {value: 'title', label: 'Title'}]} />
        {meta != null && meta.stages.length > 0 && <Chips label="Stage" value={f.stageId} onChange={set('stageId')} options={[any, ...meta.stages.map(s => ({value: s.id, label: s.name}))]} />}
        <Chips label="Priority" value={f.priority} onChange={set('priority')} options={[any, {value: 'URGENT', label: 'Urgent'}, {value: 'HIGH', label: 'High'}, {value: 'MEDIUM', label: 'Medium'}, {value: 'LOW', label: 'Low'}]} />
        {meta != null && meta.categories.length > 1 && <Chips label="Category" value={f.category} onChange={set('category')} options={[any, ...meta.categories.map(c => ({value: c, label: c}))]} />}
        {meta != null && meta.departments.length > 0 && <Chips label="Department" value={f.departmentId} onChange={set('departmentId')} options={[any, ...meta.departments.map(d => ({value: d.id, label: d.name}))]} />}
        {meta != null && meta.tags.length > 0 && <Chips label="Tag" value={f.tag} onChange={set('tag')} options={[any, ...meta.tags.slice(0, 30).map(t => ({value: t, label: t}))]} />}
        <Chips label="Conversion" value={f.conversion} onChange={set('conversion')} options={[any, {value: 'CONVERTED', label: 'Converted'}, {value: 'NOT_CONVERTED', label: 'Not converted'}, {value: 'SCHEDULED', label: 'Scheduled'}, {value: 'BLOCKED', label: 'Blocked'}, {value: 'FAILED', label: 'Failed'}]} />
        <TextAction label="Clear all filters" onPress={() => setF(NO_IDEA_FILTERS)} />
      </View>
    </Sheet>
  );
}

export function IdeasHomeScreen({navigation, route}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const isOnline = useIsOnline();
  const canCreate = useCapability('ideas.create', scope) === 'allowed';
  const canPromote = useCapability('ideas.promote', scope) === 'allowed';
  const [view, setView] = useState('all');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<IdeaFilters>(NO_IDEA_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [capture, setCapture] = useState<{draft: OfflineIdeaDraft | null} | null>(null);
  // Quick create arrives with `compose`: open New idea once, then drop the param.
  const composeRequested = route?.params?.compose === true;
  useEffect(() => {
    if (composeRequested) {
      if (canCreate) {
        setCapture({draft: null});
      }
      navigation.setParams({compose: undefined});
    }
  }, [composeRequested, canCreate, navigation]);
  const [overflowIdea, setOverflowIdea] = useState<IdeaItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const {canRead, meta, list, cached, drafts, reloadDrafts} = useIdeasInbox(scope, view, search, filters);

  useEffect(() => {
    const t = setTimeout(() => setSearch(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const open = useCallback((id: string) => navigation.navigate('IdeaDetail', {ideaId: id, workspaceId: scope.workspaceId}), [navigation, scope.workspaceId]);
  const openTask = useCallback((taskId: string) => navigation.navigate('TaskDetail', {taskId, workspaceId: scope.workspaceId}), [navigation, scope.workspaceId]);
  const openConvert = useCallback((idea: IdeaItem) => navigation.navigate('IdeaConvert', {ideaId: idea.id, workspaceId: scope.workspaceId}), [navigation, scope.workspaceId]);

  const runQuickAction = useCallback(
    async <T,>(fn: () => Promise<ScopedWriteResult<T>>) => {
      setActionError(null);
      const res = await fn();
      if (!res.stillCurrent) {
        return;
      }
      if (!res.result.ok) {
        setActionError(res.result.problem.detail ?? res.result.problem.title ?? 'Could not update idea.');
        return;
      }
      ideasChanged(scope);
      list.refresh();
    },
    [list, scope],
  );

  if (!canRead) {
    return (
      <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow viewing ideas in this workspace." />
      </View>
    );
  }

  const items = list.items.length > 0 ? list.items : (cached ?? []);
  const count = ideaFilterCount(filters);
  const narrowed = count > 0 || search.trim() !== '';

  return (
    <View style={[styles.flex, {backgroundColor: tokens.canvas}]}>
      <View style={styles.column}>
        <View style={[styles.header, {backgroundColor: tokens.canvas, borderBottomColor: tokens.hairline}]}>
          <Segmented options={IDEA_VIEWS} value={view as (typeof IDEA_VIEWS)[number]['value']} onChange={setView} />
          <View style={styles.searchRow}>
            <View style={styles.flex}>
              <SearchField
                value={text}
                onChangeText={setText}
                placeholder="Search ideas"
                accessibilityLabel="Search ideas"
              />
            </View>
            <IconButton
              icon="filter"
              label={count > 0 || filters.sort !== '' ? `Filter and sort, ${count} active` : 'Filter and sort'}
              active={count > 0 || filters.sort !== ''}
              badge={count > 0 || filters.sort !== ''}
              onPress={() => setFiltersOpen(true)}
            />
          </View>
          <View style={styles.summary}>
            <Text variant="bodySm" color="secondary" style={styles.flex}>
              {list.total != null ? `${list.total} ${list.total === 1 ? 'idea' : 'ideas'}` : ''}
            </Text>
            {narrowed && (
              <TextAction
                label="Reset"
                onPress={() => {
                  setFilters(NO_IDEA_FILTERS);
                  setText('');
                  setSearch('');
                }}
              />
            )}
          </View>
        </View>

        {drafts.length > 0 && (
          <Notice tone="warning" text={`${drafts.length} unsent ${drafts.length === 1 ? 'draft' : 'drafts'} on this device`}>
            <Button label="Resume" size="sm" variant="secondary" onPress={() => setCapture({draft: drafts[0] ?? null})} />
          </Notice>
        )}
        {actionError != null && <Notice tone="danger" text={actionError} />}
        {list.status === 'offline' && items.length > 0 && <Notice tone="warning" text="Offline. Showing the last loaded ideas." />}

        {list.status === 'loading' && items.length === 0 ? (
          <SkeletonList rows={6} />
        ) : (list.status === 'error' || list.status === 'offline' || list.status === 'denied') && items.length === 0 ? (
          <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={i => i.id}
            renderItem={({item}) => {
              const rowMenu = buildIdeaOverflowItems({
                idea: item,
                isOnline,
                canPromote,
                onVote: target => void runQuickAction(() => toggleIdeaVote(scope, target.id, !target.voted)),
                onFollow: target => void runQuickAction(() => toggleIdeaFollow(scope, target.id, !target.following)),
                onConvert: openConvert,
                onOpenTask: openTask,
              });
              return (
                <IdeaRow
                  idea={item}
                  meta={meta.data}
                  hasOverflow={rowMenu.length > 0}
                  onPress={() => open(item.id)}
                  onOverflow={() => setOverflowIdea(item)}
                  onOpenTask={openTask}
                />
              );
            }}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={tokens.brandFill} />}
            onEndReached={list.hasMore ? list.loadMore : undefined}
            onEndReachedThreshold={0.4}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={[styles.listBase, canCreate && styles.listContent]}
            ListEmptyComponent={
              <ScreenState
                kind={narrowed ? 'empty-search' : 'empty'}
                message={narrowed ? 'Try a different search or clear the filters.' : view === 'review' ? 'No ideas are waiting for review.' : 'Capture the first idea with the plus button.'}
              />
            }
            ListFooterComponent={list.hasMore ? <TextAction label={list.loadingMore ? 'Loading…' : 'Load more'} onPress={list.loadMore} /> : null}
          />
        )}
      </View>

      {filtersOpen && (
        <FilterSheet
          filters={filters}
          meta={meta.data}
          onClose={() => setFiltersOpen(false)}
          onApply={f => {
            setFilters(f);
            setFiltersOpen(false);
          }}
        />
      )}

      <ActionMenuSheet
        visible={overflowIdea != null}
        title={overflowIdea?.title ?? 'Idea actions'}
        subtitle={overflowIdea != null ? [ideaSpaceLabel(overflowIdea), stageName(overflowIdea, meta.data)].filter(Boolean).join(' · ') : undefined}
        items={
          overflowIdea != null
            ? buildIdeaOverflowItems({
                idea: overflowIdea,
                isOnline,
                canPromote,
                onVote: target => void runQuickAction(() => toggleIdeaVote(scope, target.id, !target.voted)),
                onFollow: target => void runQuickAction(() => toggleIdeaFollow(scope, target.id, !target.following)),
                onConvert: openConvert,
                onOpenTask: openTask,
              })
            : []
        }
        onClose={() => setOverflowIdea(null)}
      />

      <QuickIdeaCaptureSheet
        scope={scope}
        visible={capture != null}
        initialDraft={capture?.draft ?? null}
        categories={meta.data?.categories}
        onClose={() => setCapture(null)}
        onSaved={(id, asDraft) => {
          reloadDrafts();
          if (!asDraft && id != null) {
            list.refresh();
            open(id);
          }
        }}
      />
      {canCreate && <FloatingActionButton accessibilityLabel="New idea" onPress={() => setCapture({draft: null})} />}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  column: {flex: 1, width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  header: {borderBottomWidth: hairlineWidth},
  searchRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  listBase: {paddingHorizontal: spacing.base, paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: spacing.sm},
  listContent: {paddingBottom: 96},
  summary: {flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingHorizontal: spacing.base},
  titleRow: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
  metaRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  signalRow: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md},
  signalItem: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs},
  destinationLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: sizes.control.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  sheetBody: {paddingHorizontal: spacing.base, paddingBottom: spacing.md, gap: spacing.md},
  sheetFooter: {borderTopWidth: hairlineWidth, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
});
