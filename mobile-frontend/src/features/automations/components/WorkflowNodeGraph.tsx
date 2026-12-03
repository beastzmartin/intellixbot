/**
 * Native readable workflow logic renderer (WHEN -> IF -> THEN -> AND).
 *
 * Uses typed discriminators for known trigger and action types and renders a
 * safe descriptive fallback for any unknown node type without discarding data.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';

import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {
  describeAction,
  describeTrigger,
  type ActionConfig,
  type ConditionRule,
  type ConditionsInput,
  type TriggerConfig,
} from '../types';

function extractConditions(conditions: ConditionsInput): {op: 'AND' | 'OR'; rules: ConditionRule[]} {
  if (conditions == null) {
    return {op: 'AND', rules: []};
  }
  if (Array.isArray(conditions)) {
    return {op: 'AND', rules: conditions};
  }
  return {
    op: conditions.logicalOperator ?? 'AND',
    rules: conditions.conditions,
  };
}

function formatActionConfigSummary(action: ActionConfig): string | null {
  const cfg = action.config;
  switch (action.actionType) {
    case 'UPDATE_TASK_PRIORITY':
      return typeof cfg.priority === 'string' ? `Set priority to ${cfg.priority}` : null;
    case 'UPDATE_TASK_STATUS':
      return typeof cfg.statusId === 'string' ? `Status target: ${cfg.statusId}` : null;
    case 'ASSIGN_USER':
      if (cfg.strategy === 'ROUND_ROBIN') {
        return 'Assign via round-robin strategy';
      }
      return typeof cfg.userId === 'string' ? `Assign user: ${cfg.userId}` : null;
    case 'ASSIGN_DEPARTMENT':
      return typeof cfg.departmentId === 'string' ? `Department: ${cfg.departmentId}` : null;
    case 'ADD_COMMENT':
      return typeof cfg.content === 'string' ? `"${cfg.content.slice(0, 80)}"` : null;
    case 'SEND_NOTIFICATION':
      return typeof cfg.message === 'string' && cfg.message !== ''
        ? cfg.message.slice(0, 80)
        : typeof cfg.eventKey === 'string'
          ? `Event: ${cfg.eventKey}`
          : null;
    default: {
      const keys = Object.keys(cfg).filter(k => !/secret|token|password|auth/i.test(k));
      return keys.length > 0 ? `Configured fields: ${keys.join(', ')}` : 'Unsupported node configuration';
    }
  }
}

export function WorkflowNodeGraph({
  trigger,
  conditions,
  actions,
}: {
  trigger: TriggerConfig;
  conditions: ConditionsInput;
  actions: ReadonlyArray<ActionConfig>;
}): React.JSX.Element {
  const tokens = useTheme();
  const cond = extractConditions(conditions);

  return (
    <View style={styles.root}>
      {/* WHEN */}
      <View style={[styles.nodeCard, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
        <StatusTag label="WHEN" semantic="info" />
        <Text variant="labelMd">{describeTrigger(trigger.triggerType)}</Text>
        {trigger.options != null && Object.keys(trigger.options).length > 0 && (
          <Text variant="bodySm" color="secondary" style={styles.mono}>
            {Object.entries(trigger.options)
              .map(([k, v]) => `${k}: ${String(v)}`)
              .join(' · ')}
          </Text>
        )}
      </View>

      {/* IF */}
      {cond.rules.length > 0 && (
        <>
          <View style={styles.connectorWrap}>
            <View style={[styles.connectorLine, {backgroundColor: tokens.borderDefault}]} />
          </View>
          <View style={[styles.nodeCard, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
            <StatusTag label={`IF (${cond.op})`} semantic="warning" />
            {cond.rules.map((rule, idx) => (
              <Text key={`${rule.field}:${idx}`} variant="bodySm" color="secondary">
                • {rule.field} {rule.operator.replace(/_/g, ' ').toLowerCase()}{' '}
                {rule.value !== undefined ? String(rule.value) : ''}
              </Text>
            ))}
          </View>
        </>
      )}

      {/* THEN / AND */}
      {actions.map((action, idx) => {
        const detail = formatActionConfigSummary(action);
        return (
          <React.Fragment key={`${action.actionType}:${idx}`}>
            <View style={styles.connectorWrap}>
              <View style={[styles.connectorLine, {backgroundColor: tokens.borderDefault}]} />
            </View>
            <View style={[styles.nodeCard, {backgroundColor: tokens.surface, borderColor: tokens.borderDefault}]}>
              <StatusTag label={idx === 0 ? 'THEN' : 'AND'} semantic="success" />
              <Text variant="labelMd">{describeAction(action.actionType)}</Text>
              {detail != null && (
                <Text variant="bodySm" color="secondary">
                  {detail}
                </Text>
              )}
            </View>
          </React.Fragment>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {gap: 0},
  nodeCard: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.xs,
  },
  connectorWrap: {
    alignItems: 'center',
    height: 18,
    justifyContent: 'center',
  },
  connectorLine: {
    width: 1.5,
    height: '100%',
  },
  mono: {
    fontFamily: fontFamilies.monoRegular,
    fontSize: 12,
  },
});
