/**
 * Ideas Workspace Home Screen.
 *
 * Supports search, space tabs (All, Sketchpad/Personal, Open Floor, Team Room),
 * sort options, pagination, pull-to-refresh, offline drafts, and quick capture.
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useState} from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {invalidateScoped} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import type {IdeasStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {QuickIdeaCaptureSheet} from '../components/QuickIdeaCaptureSheet';
import {useIdeasInbox} from '../hooks/useIdeas';
import type {OfflineIdeaDraft} from '../services/ideaDraftStore';
import type {IdeaItem, IdeaScopeFilter, IdeaSpaceFilter} from '../types';

type Props = NativeStackScreenProps<IdeasStackParamList, 'IdeasHome'>;

const SPACES: ReadonlyArray<{key: IdeaSpaceFilter; label: string}> = [
  {key: 'ALL', label: 'All'},
  {key: 'SKETCHPAD', label: 'Personal'},
  {key: 'OPEN', label: 'Open Floor'},
  {key: 'TEAM', label: 'Team Room'},
];

const SCOPES: ReadonlyArray<{key: IdeaScopeFilter; label: string}> = [
  {key: 'all', label: 'Active'},
  {key: 'mine', label: 'Mine'},
  {key: 'trending', label: 'Trending'},
  {key: 'archived', label: 'Archived'},
];

export function IdeasHomeScreen({navigation}: Props): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canCreate = useCapability('ideas.create', scope) === 'allowed';

  const [space, setSpace] = useState<IdeaSpaceFilter>('ALL');
  const [scopeFilter, setScopeFilter] = useState<IdeaScopeFilter>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'recent' | 'popular' | 'priority'>('recent');
  const [captureOpen, setCaptureOpen] = useState(false);
  const [activeDraft, setActiveDraft] = useState<OfflineIdeaDraft | null>(null);

  const {canRead, meta, list, cached, drafts, reloadDrafts} = useIdeasInbox(
    scope,
    space,
    scopeFilter,
    search,
    sort,
  );

  const items: ReadonlyArray<IdeaItem> = list.items.length > 0 ? list.items : (cached ?? []);

  const openDetail = useCallback(
    (idea: IdeaItem) => {
      navigation.navigate('IdeaDetail', {
        ideaId: idea.id,
        workspaceId: scope.workspaceId,
      });
    },
    [navigation, scope.workspaceId],
  );

  if (!canRead) {
    return (
      <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
        <ScreenState kind="denied" message="Your role does not allow viewing workspace ideas." />
      </View>
    );
  }

  return (
    <View style={[styles.container, {backgroundColor: tokens.canvas}]}>
      <View style={[styles.header, {backgroundColor: tokens.surface, borderBottomColor: tokens.hairline}]}>
        <Text variant="bodySm" color="secondary" style={styles.tagline}>
          Capture now. Organize later.
        </Text>

        <View style={styles.searchRow}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search ideas"
            placeholderTextColor={tokens.textMuted}
            style={[
              styles.searchInput,
              {color: tokens.textPrimary, borderColor: tokens.borderDefault, backgroundColor: tokens.canvas},
            ]}
          />
          <Pressable
            onPress={() =>
              setSort(prev => (prev === 'recent' ? 'popular' : prev === 'popular' ? 'priority' : 'recent'))
            }
            style={[styles.sortChip, {borderColor: tokens.borderDefault, backgroundColor: tokens.canvas}]}
          >
            <Text variant="labelSm" color="secondary">
              Sort: {sort}
            </Text>
          </Pressable>
        </View>

        <View style={styles.tabRow}>
          {SPACES.map(s => {
            const active = s.key === space;
            return (
              <Pressable
                key={s.key}
                onPress={() => setSpace(s.key)}
                style={[
                  styles.tabButton,
                  active && {borderBottomColor: tokens.brandPrimary, borderBottomWidth: 2},
                ]}
              >
                <Text variant="labelSm" color={active ? 'primary' : 'secondary'}>
                  {s.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.scopeRow}>
          {SCOPES.map(sc => {
            const active = sc.key === scopeFilter;
            return (
              <Pressable
                key={sc.key}
                onPress={() => setScopeFilter(sc.key)}
                style={[
                  styles.chip,
                  {
                    borderColor: active ? tokens.brandPrimary : tokens.borderDefault,
                    backgroundColor: active ? tokens.surfaceElevated : tokens.canvas,
                  },
                ]}
              >
                <Text variant="labelSm" color={active ? 'brand' : 'secondary'}>
                  {sc.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {drafts.length > 0 && (
        <View style={[styles.draftBanner, {backgroundColor: tokens.semanticWarningSurface}]}>
          <Text variant="bodySm" color="warning" style={styles.flexOne}>
            {drafts.length} offline idea draft(s) saved locally.
          </Text>
          <Button
            label="Resume draft"
            size="sm"
            variant="secondary"
            onPress={() => {
              setActiveDraft(drafts[0] ?? null);
              setCaptureOpen(true);
            }}
          />
        </View>
      )}

      {list.status === 'loading' && items.length === 0 ? (
        <ScreenState kind="loading" />
      ) : list.status === 'error' && items.length === 0 ? (
        <ScreenState kind="error" message={list.error} onRetry={list.refresh} />
      ) : list.status === 'offline' && items.length === 0 ? (
        <ScreenState kind="offline" message={list.error} onRetry={list.refresh} />
      ) : items.length === 0 ? (
        <ScreenState
          kind={search.trim() !== '' ? 'empty-search' : 'empty'}
          message="Capture your first idea to start building."
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.id}
          refreshControl={
            <RefreshControl
              refreshing={list.refreshing}
              onRefresh={list.refresh}
              tintColor={tokens.brandPrimary}
            />
          }
          onEndReached={() => list.loadMore()}
          onEndReachedThreshold={0.4}
          contentContainerStyle={styles.listContent}
          renderItem={({item}) => (
            <Pressable
              onPress={() => openDetail(item)}
              style={({pressed}) => [
                styles.card,
                {
                  backgroundColor: tokens.surface,
                  borderBottomColor: tokens.hairline,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <View style={styles.cardTop}>
                <Text variant="labelMd" style={styles.flexOne} numberOfLines={2}>
                  {item.title}
                </Text>
                {item.linkedTaskId != null ? (
                  <StatusTag label="Converted" semantic="success" />
                ) : item.reviewStatus !== 'NONE' ? (
                  <StatusTag
                    label={item.reviewStatus.replace(/_/g, ' ')}
                    semantic={
                      item.reviewStatus === 'APPROVED'
                        ? 'success'
                        : item.reviewStatus === 'REJECTED'
                          ? 'danger'
                          : 'warning'
                    }
                  />
                ) : null}
              </View>

              {item.excerpt !== '' && (
                <Text variant="bodySm" color="secondary" numberOfLines={2}>
                  {item.excerpt}
                </Text>
              )}

              <Text variant="bodySm" color="muted" style={styles.mono}>
                {item.category} · {item.visibility === 'PRIVATE' ? 'Personal' : item.visibility === 'WORKSPACE' ? 'Open Floor' : 'Team'}
                {` · ${item.voteCount} votes · ${item.commentCount} comments`}
              </Text>
            </Pressable>
          )}
        />
      )}

      {canCreate && (
        <View style={styles.fabWrap}>
          <Button
            label="+ Capture idea"
            size="lg"
            onPress={() => {
              setActiveDraft(null);
              setCaptureOpen(true);
            }}
          />
        </View>
      )}

      <QuickIdeaCaptureSheet
        scope={scope}
        visible={captureOpen}
        initialDraft={activeDraft}
        categories={meta.data?.categories}
        onClose={() => setCaptureOpen(false)}
        onSaved={() => {
          reloadDrafts();
          invalidateScoped(['ideas'], scope);
          list.refresh();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  header: {borderBottomWidth: hairlineWidth, paddingTop: spacing.sm},
  tagline: {paddingHorizontal: spacing.base, paddingBottom: spacing.xs},
  searchRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.base,
  },
  searchInput: {
    flex: 1,
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    height: 36,
    fontFamily: fontFamilies.sansRegular,
    fontSize: 13,
  },
  sortChip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    height: 36,
  },
  tabRow: {flexDirection: 'row', paddingHorizontal: spacing.base, marginTop: spacing.xs},
  tabButton: {paddingVertical: spacing.sm, paddingHorizontal: spacing.md},
  scopeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
  },
  chip: {
    borderWidth: hairlineWidth,
    borderRadius: radius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  draftBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  flexOne: {flex: 1},
  listContent: {paddingBottom: 96},
  card: {
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderBottomWidth: hairlineWidth,
    gap: 4,
  },
  cardTop: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm},
  mono: {fontFamily: fontFamilies.monoRegular, fontSize: 11},
  fabWrap: {
    position: 'absolute',
    right: spacing.base,
    bottom: spacing.base,
  },
});
