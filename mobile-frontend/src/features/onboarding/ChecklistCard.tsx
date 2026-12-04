/**
 * Repo unit 15 — getting-started checklist on the workspace home
 * (GET /me/onboarding/checklist?workspaceId, computed by the server from real
 * data; POST …/checklist/dismiss hides it for this person in this workspace).
 * Hidden when the server says it isn't visible, and on any failed read.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Button} from '../../design/components/Button';
import {ListRow, SectionHeader} from '../../design/components/ListRow';
import {spacing} from '../../design/theme';
import type {ConfirmedScope} from '../workspaces/types';

import {dismissChecklist, loadChecklist} from './api';
import type {Checklist} from './schemas';

export function ChecklistCard({scope}: {scope: ConfirmedScope}): React.JSX.Element | null {
  const [data, setData] = useState<Checklist | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(async (signal: AbortSignal) => {
    const r = await loadChecklist(scope.workspaceId, signal);
    if (mounted.current && r.ok) {
      setData(r.data);
    }
  }, [scope.workspaceId]);

  useEffect(() => {
    mounted.current = true;
    const ctl = new AbortController();
    void load(ctl.signal);
    return () => {
      mounted.current = false;
      ctl.abort();
    };
  }, [load]);

  if (data == null || !data.visible || data.items.length === 0) {
    return null;
  }
  return (
    <View>
      <SectionHeader title="Getting started" meta={`${data.completed}/${data.total}`} />
      {data.items.map(i => (
        <ListRow key={i.key} title={i.label} subtitle={i.description ?? null} meta={i.done ? 'Done' : null} accessibilityLabel={`${i.label}${i.done ? ', done' : ''}`} />
      ))}
      <View style={styles.pad}>
        <Button
          label="Hide checklist"
          size="sm"
          variant="ghost"
          loading={busy}
          onPress={async () => {
            setBusy(true);
            const r = await dismissChecklist(scope.workspaceId);
            if (!mounted.current) {
              return;
            }
            setBusy(false);
            if (r.ok) {
              setData({...data, visible: false});
            }
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({pad: {paddingHorizontal: spacing.base, alignItems: 'flex-start'}});
