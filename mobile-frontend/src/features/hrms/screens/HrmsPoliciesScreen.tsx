import React, {useCallback, useEffect, useState} from 'react';
import {RefreshControl, ScrollView} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import {Panel} from '../../../components/Panel';
import {ListRow, SectionHeader} from '../../../design/components/ListRow';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {spacing, useTheme} from '../../../design/theme';
import {useScope} from '../../workspaces';
import {acknowledgeHrmsPolicy, fetchHrmsPolicies, type HrmsPolicy} from '../api';

export function HrmsPoliciesScreen(): React.JSX.Element {
  const scope = useScope();
  const tokens = useTheme();
  const canView = useCapability('hrms.policies') === 'allowed';
  const [policies, setPolicies] = useState<HrmsPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    const res = await fetchHrmsPolicies(scope);
    if (res?.ok) {
      setPolicies(res.data);
    } else if (res && !res.ok) {
      setError(res.problem.detail ?? res.problem.title);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    if (canView) {
      void load();
    } else {
      setLoading(false);
    }
  }, [canView, load]);

  if (!canView) {
    return <ScreenState kind="denied" message="Workforce policies aren’t available for your role." />;
  }

  return (
    <ScrollView
      style={{backgroundColor: tokens.canvas}}
      contentContainerStyle={{paddingBottom: spacing['2xl']}}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} tintColor={tokens.textMuted} />}
    >
      {error != null && (
        <Panel title="Policies error">
          <Text variant="bodySm" color="secondary">
            {error}
          </Text>
        </Panel>
      )}

      <SectionHeader title={`Active policies (${policies.length})`} />
      {policies.length === 0 && !loading ? (
        <ScreenState kind="empty" message="No workforce policies published yet." />
      ) : (
        policies.map(pol => (
          <ListRow
            key={pol.id}
            title={`${pol.title} (v${pol.version})`}
            subtitle={`${pol.category} · ${pol.scopeType} · Effective ${pol.effectiveFrom.slice(0, 10)}`}
            meta={
              pol.acknowledgedByMe
                ? 'Ack'
                : pol.requiresAcknowledgment && pol.appliesToMe
                  ? 'Tap to ack'
                  : undefined
            }
            onPress={
              pol.requiresAcknowledgment && pol.appliesToMe && !pol.acknowledgedByMe
                ? (): void => {
                    void acknowledgeHrmsPolicy(scope, pol.id).then(load);
                  }
                : undefined
            }
          />
        ))
      )}
    </ScrollView>
  );
}
