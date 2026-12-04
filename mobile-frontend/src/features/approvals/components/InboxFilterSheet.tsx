/** View, sort and server-side filters of the approval inbox. */

import React, {useCallback, useState} from 'react';
import {View} from 'react-native';

import {useScopedQuery} from '../../../api/scoped';
import {Chips, FormSheet, TextAction} from '../../../components/workflow';
import {Button} from '../../../design/components/Button';
import {spacing} from '../../../design/theme';
import {fetchWorkspaceProjects} from '../../ideas/api/ideasApi';
import type {ConfirmedScope} from '../../workspaces/types';
import {MAIN_VIEWS, NO_FILTERS, SORTS, type InboxFilters, type ViewDef} from '../logic';

import {PersonPicker} from './PersonPicker';

const opt = (values: ReadonlyArray<[string, string]>) => [{value: '', label: 'Any'}, ...values.map(([value, label]) => ({value, label}))];

const PRIORITIES = opt([['URGENT', 'Urgent'], ['HIGH', 'High'], ['MEDIUM', 'Medium'], ['LOW', 'Low']]);
const STATUSES = opt([['PENDING', 'Pending'], ['IN_REVIEW', 'In review'], ['APPROVED', 'Approved'], ['CHANGES_REQUESTED', 'Changes requested'], ['REJECTED', 'Rejected'], ['WITHDRAWN', 'Withdrawn'], ['CANCELLED', 'Cancelled']]);
const WITHIN: Array<{value: InboxFilters['within']; label: string}> = [{value: '', label: 'Any time'}, {value: '7', label: 'Last 7 days'}, {value: '30', label: 'Last 30 days'}];

export function InboxFilterSheet({scope, view, extraViews, filters, onApply, onClose}: {
  scope: ConfirmedScope;
  view: string;
  extraViews: ReadonlyArray<ViewDef>;
  filters: InboxFilters;
  onApply: (view: string, filters: InboxFilters) => void;
  onClose: () => void;
}): React.JSX.Element {
  const [nextView, setNextView] = useState(view);
  const [f, setF] = useState(filters);
  const [pickingPerson, setPickingPerson] = useState(false);
  const set = <K extends keyof InboxFilters>(key: K, value: InboxFilters[K]) => setF(prev => ({...prev, [key]: value}));
  const projects = useScopedQuery({
    scope,
    key: ['approvals-filter-projects'],
    enabled: true,
    load: useCallback(signal => fetchWorkspaceProjects(scope, signal), [scope]),
  });

  return (
    <FormSheet title="Filter and sort" onClose={onClose} footer={<Button label="Show results" size="lg" onPress={() => onApply(nextView, f)} />}>
      <Chips label="View" value={nextView} onChange={setNextView} options={[...MAIN_VIEWS, ...extraViews].map(v => ({value: v.key, label: v.label}))} />
      <Chips label="Sort" value={f.sort} onChange={v => set('sort', v)} options={SORTS.map(s => ({value: s.value as string, label: s.label}))} />
      <Chips label="Priority" value={f.priority} onChange={v => set('priority', v)} options={PRIORITIES} />
      <Chips label="Status" value={f.status} onChange={v => set('status', v)} options={STATUSES} />
      <Chips label="Submitted" value={f.within} onChange={v => set('within', v)} options={WITHIN} />
      {projects.data != null && projects.data.length > 0 && (
        <Chips
          label="Project"
          value={f.projectId}
          onChange={id => setF(prev => ({...prev, projectId: id, projectName: projects.data?.find(p => p.id === id)?.name ?? ''}))}
          options={[{value: '', label: 'Any'}, ...projects.data.map(p => ({value: p.id, label: p.name}))]}
        />
      )}
      <View style={{gap: spacing.xs}}>
        {pickingPerson ? (
          <PersonPicker
            scope={scope}
            label="Requester or assignee"
            selected={f.employeeId === '' ? null : {id: f.employeeId, name: f.employeeName}}
            onSelect={p => setF(prev => ({...prev, employeeId: p?.id ?? '', employeeName: p?.name ?? ''}))}
          />
        ) : (
          <TextAction label={f.employeeId === '' ? 'Filter by person' : `Person: ${f.employeeName}`} onPress={() => setPickingPerson(true)} />
        )}
      </View>
      <TextAction label="Clear all filters" onPress={() => setF(NO_FILTERS)} />
    </FormSheet>
  );
}
