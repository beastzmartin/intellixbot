/**
 * Repo unit 15 — getting-started checklist on the workspace home
 * (GET /me/onboarding/checklist?workspaceId, computed by the server from real
 * data; POST …/checklist/dismiss hides it for this person in this workspace).
 * Hidden when the server says it isn't visible, and on any failed read.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Panel} from '../../components/Panel';
import {Button} from '../../design/components/Button';
import {Icon} from '../../design/components/Icon';
import {Text} from '../../design/components/Text';
import {hairlineWidth, spacing, useTheme} from '../../design/theme';
import type {ConfirmedScope} from '../workspaces/types';

import {dismissChecklist, loadChecklist} from './api';
import type {Checklist} from './schemas';

export function ChecklistCard({scope}: {scope: ConfirmedScope}): React.JSX.Element | null {
  const tokens = useTheme();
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
    <View style={styles.wrap}>
      <Panel quiet flush title={`Getting started · ${data.completed}/${data.total}`}>
        <View>
          {data.items.map((i, idx) => (
            <View
              key={i.key}
              accessible
              accessibilityLabel={`${i.label}${i.done ? ', done' : ''}`}
              style={[styles.itemRow, idx > 0 && {borderTopWidth: hairlineWidth, borderTopColor: tokens.hairline}]}
            >
              <Icon name="check-circle" size={16} color={i.done ? tokens.semanticSuccess : tokens.textTertiary} />
              <View style={styles.flex}>
                <Text variant="bodySm" color={i.done ? 'muted' : 'secondary'}>
                  {i.label}
                </Text>
                {i.description != null && i.description !== '' && (
                  <Text variant="caption" color="muted">
                    {i.description}
                  </Text>
                )}
              </View>
              {i.done && (
                <Text variant="caption" color="muted">
                  Done
                </Text>
              )}
            </View>
          ))}
        </View>
        <View style={styles.footer}>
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
      </Panel>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {paddingHorizontal: spacing.base},
  itemRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm},
  flex: {flex: 1, gap: 2},
  footer: {alignItems: 'flex-start'},
});
