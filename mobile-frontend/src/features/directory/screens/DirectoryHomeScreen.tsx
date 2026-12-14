import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useEffect, useMemo, useState} from 'react';
import {FlatList, RefreshControl, StyleSheet, View} from 'react-native';

import type {CapabilityId} from '../../../access/capabilities';
import {useCapability} from '../../../access/usePermission';
import type {DepartmentCard, PersonRow, Team} from '../../../api/responses';
import {useScopedPagedList, useScopedQuery, type QueryStatus} from '../../../api/scoped';
import {Button} from '../../../design/components/Button';
import {ListRow} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {SearchField} from '../../../design/components/SearchField';
import {Segmented} from '../../../design/components/Segmented';
import {SkeletonList} from '../../../design/components/Skeleton';
import {Text} from '../../../design/components/Text';
import {sizes, spacing, useTheme} from '../../../design/theme';
import type {DirectoryStackParamList} from '../../../navigation/types';
import {useScope} from '../../workspaces';
import {
  DEPARTMENTS_PAGE_SIZE,
  PEOPLE_PAGE_SIZE,
  loadDepartmentsPage,
  loadPeoplePage,
  loadTeams,
} from '../api';
import {departmentSubtitle} from '../logic';

type Props = NativeStackScreenProps<DirectoryStackParamList, 'DirectoryHome'>;
type Segment = 'people' | 'departments' | 'teams';

const SEGMENT_CAPABILITY: Record<Segment, CapabilityId> = {
  people: 'directory.people',
  departments: 'directory.departments',
  teams: 'directory.teams',
};

function useDebounced(value: string, ms: number): string {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function stateKind(status: QueryStatus, isEmpty: boolean, searching: boolean) {
  if (status === 'loading') {return 'loading' as const;}
  if (status === 'denied') {return 'denied' as const;}
  if (status === 'offline') {return 'offline' as const;}
  if (status === 'error') {return 'error' as const;}
  if (isEmpty) {return searching ? ('empty-search' as const) : ('empty' as const);}
  return null;
}

export function DirectoryHomeScreen({navigation, route}: Props): React.JSX.Element {
  const tokens = useTheme();
  const scope = useScope();
  const people = useCapability('directory.people');
  const departments = useCapability('directory.departments');
  const teams = useCapability('directory.teams');
  const canAdd = useCapability('people.add') === 'allowed';
  const canOrgChart = useCapability('hierarchy.read') === 'allowed';
  const orgInvites = useCapability('invitations.organization');

  // Directory tabs render individually strictly from resolved `'allowed'` capabilities.
  // An unresolved organization check never unlocks Teams, and Teams access never unlocks People or Departments.
  const canPeople = people === 'allowed';
  const canDepartments = departments === 'allowed';
  const canTeams = teams === 'allowed' && scope.organizationId != null;
  const canOrgInvites = scope.organizationId != null && orgInvites === 'allowed';

  const segments = useMemo(() => {
    const out: {value: Segment; label: string}[] = [];
    if (canPeople) {out.push({value: 'people', label: 'People'});}
    if (canDepartments) {out.push({value: 'departments', label: 'Departments'});}
    if (canTeams) {out.push({value: 'teams', label: 'Teams'});}
    return out;
  }, [canPeople, canDepartments, canTeams]);

  const wanted = route?.params?.segment;
  const [segment, setSegment] = useState<Segment | null>(
    (wanted != null && segments.some(s => s.value === wanted) ? wanted : null) ?? segments[0]?.value ?? null,
  );
  useEffect(() => {
    if (segment == null || !segments.some(s => s.value === segment)) {
      setSegment(segments[0]?.value ?? null);
    }
  }, [segments, segment]);

  const [search, setSearch] = useState('');
  const query = useDebounced(search, 300);
  useEffect(() => setSearch(''), [segment]);

  const peopleList = useScopedPagedList<PersonRow>({
    scope,
    key: ['people', query],
    enabled: segment === 'people' && canPeople,
    pageSize: PEOPLE_PAGE_SIZE,
    loadPage: (page, signal) => loadPeoplePage(scope, query, page, signal),
  });
  const departmentList = useScopedPagedList<DepartmentCard>({
    scope,
    key: ['departments', query],
    enabled: segment === 'departments' && canDepartments,
    pageSize: DEPARTMENTS_PAGE_SIZE,
    loadPage: (page, signal) => loadDepartmentsPage(scope, query, page, signal),
  });
  const teamList = useScopedQuery<Team[]>({
    scope,
    key: ['teams'],
    enabled: segment === 'teams' && canTeams,
    load: signal => loadTeams(scope, signal),
  });

  if (segments.length === 0 || segment == null) {
    const blockedByUnresolvedTeams =
      !canPeople && !canDepartments && scope.organizationId != null && teams === 'unresolved';
    return (
      <ScreenState
        kind="denied"
        message={
          blockedByUnresolvedTeams
            ? 'Directory access has not been confirmed for this organization yet.'
            : 'No directory is available to you in this workspace.'
        }
      />
    );
  }

  const searchable = segment !== 'teams';
  const header = (
    <View style={{backgroundColor: tokens.canvas}}>
      {(canAdd || canOrgChart || (canOrgInvites && canAdd)) && (
        <View style={styles.adminRow}>
          {canAdd && <Button label="Add people" size="sm" onPress={() => navigation.navigate('AddPeople')} />}
          {canOrgChart && <Button label="Org chart" size="sm" variant="secondary" onPress={() => navigation.navigate('OrgChart')} />}
          {canAdd && canOrgInvites && <Button label="Organization invitations" size="sm" variant="ghost" onPress={() => navigation.navigate('OrganizationInvitations')} />}
        </View>
      )}
      {segments.length > 1 && (
        <Segmented
          options={segments}
          value={segment}
          onChange={s => {
            if (SEGMENT_CAPABILITY[s] != null) {setSegment(s);}
          }}
        />
      )}
      {searchable && (
        <View style={styles.searchWrap}>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder={segment === 'people' ? 'Search people' : 'Search departments'}
            accessibilityLabel={segment === 'people' ? 'Search people' : 'Search departments'}
          />
        </View>
      )}
    </View>
  );

  if (segment === 'teams') {
    const items = teamList.data ?? [];
    const kind = stateKind(teamList.status, items.length === 0, false);
    return (
      <FlatList
        style={{backgroundColor: tokens.canvas}}
        contentContainerStyle={styles.content}
        data={kind == null ? items : []}
        keyExtractor={t => t.id}
        ListHeaderComponent={header}
        ListEmptyComponent={
          kind === 'loading' ? (
            <SkeletonList rows={6} leading="square" label="Loading teams" />
          ) : kind != null ? (
            <ScreenState kind={kind} message={teamList.error} onRetry={teamList.refresh} />
          ) : null
        }
        refreshControl={<RefreshControl refreshing={teamList.refreshing} onRefresh={teamList.refresh} />}
        renderItem={({item}) => (
          <ListRow
            title={item.name}
            subtitle={item.status !== 'ACTIVE' ? 'Archived' : item.description ?? null}
            meta={item._count != null ? String(item._count.members) : null}
            showChevron
            onPress={() =>
              navigation.navigate('TeamDetail', {organizationId: item.organizationId, teamId: item.id, name: item.name})
            }
          />
        )}
      />
    );
  }

  const list = segment === 'people' ? peopleList : departmentList;
  const kind = stateKind(list.status, list.items.length === 0, query.trim() !== '');
  return (
    <FlatList<PersonRow | DepartmentCard>
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={styles.content}
      data={kind == null ? (list.items as ReadonlyArray<PersonRow | DepartmentCard>) : []}
      keyExtractor={item => item.id}
      ListHeaderComponent={header}
      ListEmptyComponent={
        kind === 'loading' ? (
          <SkeletonList rows={6} leading={segment === 'people' ? 'circle' : 'square'} label={segment === 'people' ? 'Loading people' : 'Loading departments'} />
        ) : kind != null ? (
          <ScreenState kind={kind} message={list.error} onRetry={list.refresh} />
        ) : null
      }
      ListFooterComponent={
        list.total != null && list.items.length > 0 ? (
          <Text variant="labelSm" color="muted" style={styles.footer}>
            {list.loadingMore ? 'Loading more…' : `${list.items.length} of ${list.total}`}
          </Text>
        ) : null
      }
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} />}
      onEndReachedThreshold={0.4}
      onEndReached={list.loadMore}
      keyboardShouldPersistTaps="handled"
      renderItem={({item}) =>
        segment === 'people' ? (
          <PersonListRow
            person={item as PersonRow}
            onPress={p => navigation.navigate('PersonDetail', {workspaceId: scope.workspaceId, memberId: p.id, name: p.name})}
          />
        ) : (
          <ListRow
            title={(item as DepartmentCard).name}
            subtitle={departmentSubtitle(item as DepartmentCard)}
            meta={(item as DepartmentCard).totalMembers != null ? String((item as DepartmentCard).totalMembers) : null}
            showChevron
            onPress={() =>
              navigation.navigate('DepartmentDetail', {
                workspaceId: scope.workspaceId,
                departmentId: item.id,
                name: (item as DepartmentCard).name,
              })
            }
          />
        )
      }
    />
  );
}

const STATE_LABELS: Record<string, string> = {
  PENDING_VERIFICATION: 'Pending',
  PENDING_INVITATION: 'Invited',
  ACTIVATION_EXPIRED: 'Activation expired',
  SUSPENDED: 'Suspended',
  ARCHIVED: 'Archived',
  EXPIRED: 'Access ended',
  DRAFT: 'Draft',
};

function PersonListRow({person, onPress}: {person: PersonRow; onPress: (p: PersonRow) => void}): React.JSX.Element {
  const subtitle = [person.designation, person.role?.name, STATE_LABELS[person.state]].filter(Boolean).join(' · ');
  // Only workspace members have a detail read (people-directory.service.ts detail()).
  return (
    <ListRow
      title={person.name}
      subtitle={subtitle || null}
      showChevron={person.kind === 'MEMBER'}
      onPress={person.kind === 'MEMBER' ? () => onPress(person) : undefined}
    />
  );
}

const styles = StyleSheet.create({
  content: {paddingBottom: spacing['2xl'], width: '100%', maxWidth: sizes.maxContent, alignSelf: 'center'},
  adminRow: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingHorizontal: spacing.base, paddingTop: spacing.sm},
  searchWrap: {paddingHorizontal: spacing.base, paddingBottom: spacing.sm},
  footer: {textAlign: 'center', padding: spacing.base, fontVariant: ['tabular-nums']},
});
