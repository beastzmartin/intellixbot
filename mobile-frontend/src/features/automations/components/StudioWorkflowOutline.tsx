/**
 * Native read-only Automation Studio v1 graph outline renderer.
 *
 * Displays any Studio definition — including typed branches, parallel paths,
 * explicit ANY/ALL joins, waits, timeouts, and pinned sub-workflows — and
 * surfaces read-only preservation notices when basic mobile edits are blocked.
 */

import React, {useMemo} from 'react';
import {StyleSheet, View} from 'react-native';

import {StatusTag, type StatusSemantic} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {
  basicEditBlockers,
  describeStudioNodeSummary,
  outlineDefinition,
  studioNodeTitle,
  type StudioDefinition,
  type StudioNode,
} from '../types/studioDefinition';

function viaSemantic(via: string, kind: StudioNode['kind']): StatusSemantic {
  switch (via) {
    case 'when':
      return 'info';
    case 'if yes':
      return 'success';
    case 'if no':
    case 'if rejected':
    case 'if it times out':
    case 'if funds run short':
      return 'warning';
    case 'if it fails':
      return 'danger';
    case 'not connected':
      return 'neutral';
    default:
      return kind === 'CONDITION' ? 'warning' : 'success';
  }
}

export interface StudioWorkflowOutlineProps {
  definition: StudioDefinition;
  engine?: string | undefined;
  hasDraft?: boolean | undefined;
}

export function StudioWorkflowOutline({
  definition,
  engine,
  hasDraft = false,
}: StudioWorkflowOutlineProps): React.JSX.Element {
  const tokens = useTheme();

  const lines = useMemo(
    () => outlineDefinition(definition, studioNodeTitle),
    [definition],
  );
  const blockers = useMemo(() => basicEditBlockers(definition), [definition]);
  const nodeMap = useMemo(() => {
    const map = new Map<string, StudioNode>();
    for (const node of definition.nodes) {
      map.set(node.id, node);
    }
    return map;
  }, [definition.nodes]);

  const incomingCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of definition.edges) {
      counts.set(edge.to, (counts.get(edge.to) ?? 0) + 1);
    }
    return counts;
  }, [definition.edges]);

  return (
    <View style={styles.root}>
      {hasDraft && (
        <View
          style={[
            styles.noticeCard,
            {backgroundColor: tokens.semanticInfoSurface, borderColor: tokens.borderDefault},
          ]}
        >
          <StatusTag label="UNPUBLISHED DRAFT" semantic="info" />
          <Text variant="bodySm" color="secondary">
            An unpublished draft exists in Automation Studio. Running executions remain pinned to their published version.
          </Text>
        </View>
      )}

      {(blockers.length > 0 || engine === 'STUDIO_V1') && (
        <View
          style={[
            styles.noticeCard,
            {backgroundColor: tokens.surfaceElevated, borderColor: tokens.borderDefault},
          ]}
        >
          <StatusTag
            label={blockers.length > 0 ? 'ADVANCED GRAPH · PRESERVED READ-ONLY' : 'STUDIO WORKFLOW'}
            semantic={blockers.length > 0 ? 'warning' : 'info'}
          />
          {blockers.length > 0 ? (
            <>
              <Text variant="bodySm" color="secondary">
                Basic editing is unavailable for this graph. Mobile preserves the complete workflow definition without rewriting it; edit advanced steps in Web Automation Studio.
              </Text>
              {blockers.map(reason => (
                <Text key={reason} variant="bodySm" color="muted">
                  - {reason}
                </Text>
              ))}
            </>
          ) : (
            <Text variant="bodySm" color="secondary">
              Linear Automation Studio workflow. Full graph metadata and layout are preserved intact.
            </Text>
          )}
        </View>
      )}

      {lines.map((line, index) => {
        const node = nodeMap.get(line.nodeId);
        const summary = !line.joinReference && node != null ? describeStudioNodeSummary(node) : null;
        const isJoinTarget = !line.joinReference && (incomingCount.get(line.nodeId) ?? 0) > 1;
        const indent = Math.min(line.depth, 4) * spacing.md;

        return (
          <React.Fragment key={`${line.nodeId}:${line.via}:${index}`}>
            {index > 0 && (
              <View style={[styles.connectorWrap, {marginLeft: indent}]}>
                <View style={[styles.connectorLine, {backgroundColor: tokens.borderDefault}]} />
              </View>
            )}
            <View
              style={[
                styles.nodeCard,
                {
                  marginLeft: indent,
                  backgroundColor: line.joinReference ? tokens.surfaceElevated : tokens.surface,
                  borderColor: tokens.borderDefault,
                },
              ]}
            >
              <View style={styles.tagRow}>
                <StatusTag
                  label={line.via.toUpperCase()}
                  semantic={viaSemantic(line.via, line.kind)}
                />
                {line.joinReference && (
                  <StatusTag
                    label={line.joinAll ? 'JOINS STEP ABOVE (ALL PATHS)' : 'JOINS STEP ABOVE (ANY PATH)'}
                    semantic="neutral"
                  />
                )}
                {isJoinTarget && (
                  <StatusTag
                    label={line.joinAll ? 'JOIN: ALL PATHS' : 'JOIN: ANY PATH'}
                    semantic="info"
                  />
                )}
              </View>
              <Text variant="labelMd">{line.title}</Text>
              {summary != null && (
                <Text variant="bodySm" color="secondary">
                  {summary}
                </Text>
              )}
              {!line.joinReference && node != null && (
                <Text variant="bodySm" color="muted" style={styles.mono}>
                  {node.capability.key}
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
  root: {
    gap: 0,
  },
  noticeCard: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  nodeCard: {
    borderWidth: hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.base,
    gap: spacing.xs,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  connectorWrap: {
    alignItems: 'flex-start',
    paddingLeft: spacing.base,
    height: 14,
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
