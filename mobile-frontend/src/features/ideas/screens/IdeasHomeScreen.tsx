/**
 * Ideas workspace: a compact, searchable list of what the server lets this
 * person see in the active workspace, with quick capture one tap away.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useState} from 'react';
import {FlatList, Pressable, RefreshControl, StyleSheet, View} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Chips, FormSheet, MAX_COLUMN, Notice, TextAction} from '../../../components/workflow';
import {Button} from '../../../design/components/Button';
import {FloatingActionButton} from '../../../design/components/FloatingActionButton';
import {IconButton} from '../../../design/components/IconButton';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../../design/theme';
import type {IdeasStackParamList} from '../../../navigation/types';
import {Avatar} from '../../account/Avatar';
import {TONE_TEXT} from '../../approvals/components/ApprovalRow';
import {relativeTime} from '../../approvals/logic';
import {Skeleton} from '../../tasks/workspace/ui';
import {useScope} from '../../workspaces';
import {QuickIdeaCaptureSheet} from '../components/QuickIdeaCaptureSheet';
import {useIdeasInbox} from '../hooks/useIdeas';
import {IDEA_VIEWS, ideaFilterCount, NO_IDEA_FILTERS, reviewMeta, stageName, type IdeaFilters} from '../logic';
import type {OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaItem, IdeaMeta} from '../types';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeasHome'>;

function IdeaRow({idea, meta, onPress}: {idea: IdeaItem; meta: IdeaMeta | null; onPress: () => void}): React.JSX.Element {
  const tokens = useTheme();
  const review = idea.linkedTaskId != null ? {label: 'Converted', tone: 'success' as const} : reviewMeta(idea.reviewStatus);
  const author = idea.author?.displayName ?? 'Member';
  const line = [stageName(idea, meta), author, relativeTime(idea.lastActivityAt ?? idea.updatedAt ?? idea.createdAt)].filter(Boolean).join(' · ');
  const counts = [
    `${idea.voteCount} ${idea.voteCount === 1 ? 'vote' : 'votes'}`,
    `${idea.commentCount} ${idea.commentCount === 1 ? 'comment' : 'comments'}`,
    idea.priority === 'HIGH' || idea.priority === 'URGENT' ? `${idea.priority === 'URGENT' ? 'Urgent' : 'High'} priority` : null,
    idea.visibility === 'PRIVATE' ? 'Only you' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[idea.title, review?.label, line, counts].filter(Boolean).join(', ')}
      style={({pressed}) => [styles.row, {borderBottomColor: tokens.hairline, backgroundColor: pressed ? tokens.surfaceElevated : tokens.surface}]}
    >
      <Avatar name={author} url={idea.author?.avatarUrl} size={32} />
      <View style={styles.rowBody}>
        <View style={styles.line}>
          <Text variant="bodyMd" numberOfLines={2} style={styles.flex}>
            {idea.title}
          </Text>
          {review != null && (
            <Text variant="labelSm" color={TONE_TEXT[review.tone]}>
              {review.label}
            </Text>
          )}
        </View>
        {idea.excerpt !== '' && (
          <Text variant="bodySm" color="secondary" numberOfLines={1}>
            {idea.excerpt}
          </Text>
        )}
        <Text variant="bodySm" color="secondary" numberOfLines={1}>
          {line}
        </Text>
        <Text variant="caption" color={idea.capabilities?.review === true && idea.reviewStatus === 'PENDING' ? 'brand' : 'muted'}>
          {idea.capabilities?.review === true && idea.reviewStatus === 'PENDING' ? 'Waiting for your review · ' : ''}
          {counts}
        </Text>
      </View>
    </Pressable>
  );
}

function FilterSheet({filters, meta, onApply, onClose}: {filters: IdeaFilters; meta: IdeaMeta | null; onApply: (f: IdeaFilters) => void; onClose: () => void}): React.JSX.Element {
  const [f, setF] = useState(filters);
  const set = <K extends keyof IdeaFilters>(k: K) => (v: IdeaFilters[K]) => setF(prev => ({...prev, [k]: v}));
  const any = {value: '', label: 'Any'};
  return (
    <FormSheet title="Filter and sort" onClose={onClose} footer={<Button label="Show ideas" size="lg" onPress={() => onApply(f)} />}>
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
    </FormSheet>
  );
}

export function IdeasHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canCreate = useCapability('ideas.create', scope) === 'allowed';
  const [view, setView] = useState('all');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<IdeaFilters>(NO_IDEA_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [capture, setCapture] = useState<{draft: OfflineIdeaDraft | null} | null>(null);
  const {canRead, meta, list, cached, drafts, reloadDrafts} = useIdeasInbox(scope, view, search, filters);

  useEffect(() => {
    const t = setTimeout(() => setSearch(text), 300);
    return () => clearTimeout(t);
  }, [text]);

  const open = useCallback((id: string) => navigation.navigate('IdeaDetail', {ideaId: id, workspaceId: scope.workspaceId}), [navigation, scope.workspaceId]);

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
        <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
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
        {list.status === 'offline' && items.length > 0 && <Notice tone="warning" text="Offline. Showing the last loaded ideas." />}

        {list.status === 'loading' && items.length === 0 ? (
          <Skeleton rows={6} />
        ) : (list.status === 'error' || list.status === 'offline' || list.status === 'denied') && items.length === 0 ? (
          <ScreenState kind={list.status} message={list.error} onRetry={list.refresh} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={i => i.id}
            renderItem={({item}) => <IdeaRow idea={item} meta={meta.data} onPress={() => open(item.id)} />}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={tokens.brandFill} />}
            onEndReached={list.hasMore ? list.loadMore : undefined}
            onEndReachedThreshold={0.4}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={canCreate ? styles.listContent : undefined}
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
  column: {flex: 1, width: '100%', maxWidth: MAX_COLUMN, alignSelf: 'center'},
  header: {borderBottomWidth: hairlineWidth},
  searchRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  listContent: {paddingBottom: 88},
  summary: {flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingHorizontal: spacing.base},
  row: {flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.base, paddingVertical: spacing.md, borderBottomWidth: hairlineWidth},
  rowBody: {flex: 1, gap: 3},
  line: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm},
});
