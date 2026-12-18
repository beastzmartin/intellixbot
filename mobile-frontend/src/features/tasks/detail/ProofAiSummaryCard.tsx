/**
 * Advisory AI summary of the proof under review (Mobile Part 4, B3). Reviewers only, on request (each request
 * goes through the central AI engine and its limits and billing). It is shown apart from the evidence and
 * the decision buttons, carries the server's advisory notice, and never approves, rejects or changes anything.
 */

import React, {useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {ConfirmedScope} from '../../workspaces/types';
import {requestProofAiSummary, type ProofAiSummary} from '../api/proofAiSummary';

const SECTIONS: ReadonlyArray<{key: keyof NonNullable<ProofAiSummary['summary']>; title: string}> = [
  {key: 'relevantObservations', title: 'Observations'},
  {key: 'potentialInconsistencies', title: 'Possible inconsistencies'},
  {key: 'missingOrUnclear', title: 'Missing or unclear'},
  {key: 'questionsForReviewer', title: 'Questions to check'},
  {key: 'visibleText', title: 'Text seen in images'},
];

export function ProofAiSummaryCard({scope, taskId, proofId, online}: {scope: ConfirmedScope; taskId: string; proofId: string; online: boolean}): React.JSX.Element {
  const tokens = useTheme();
  const [state, setState] = useState<{kind: 'idle'} | {kind: 'loading'} | {kind: 'error'; message: string} | {kind: 'ready'; data: ProofAiSummary}>({kind: 'idle'});
  const inFlight = useRef(false);

  const run = async (): Promise<void> => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setState({kind: 'loading'});
    try {
      const {result, stillCurrent} = await requestProofAiSummary(scope, taskId, proofId);
      if (!stillCurrent) {
        return;
      }
      if (result.ok) {
        setState({kind: 'ready', data: result.data});
      } else {
        setState({
          kind: 'error',
          message: result.isNetworkError ? 'No connection. The summary needs the server.' : result.problem.detail ?? 'The AI summary is not available right now.',
        });
      }
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <View style={[styles.card, {borderColor: tokens.hairline, backgroundColor: tokens.surface}]} accessibilityLabel="AI summary of the evidence, advisory">
      <Text variant="labelMd">AI summary · advisory</Text>
      {state.kind !== 'ready' && (
        <>
          <Text variant="bodySm" color="secondary">
            Ask AI to describe this evidence before you decide. It does not approve or reject anything, and AI usage may be charged to the workspace.
          </Text>
          {state.kind === 'error' && (
            <Text variant="bodySm" color="danger" accessibilityLiveRegion="polite">
              {state.message}
            </Text>
          )}
          <Button
            label={state.kind === 'error' ? 'Try again' : 'Summarise evidence'}
            size="sm"
            variant="secondary"
            icon="sparkles"
            loading={state.kind === 'loading'}
            disabled={!online || state.kind === 'loading'}
            onPress={() => void run()}
          />
        </>
      )}
      {state.kind === 'ready' && <SummaryBody data={state.data} />}
    </View>
  );
}

function SummaryBody({data}: {data: ProofAiSummary}): React.JSX.Element {
  const s = data.summary;
  return (
    <View style={styles.body} accessibilityLiveRegion="polite">
      <Text variant="bodySm" color="warning">
        {data.notice}
      </Text>
      {data.status === 'NO_ANALYSABLE_EVIDENCE' || s == null ? (
        <Text variant="bodyMd">There is nothing in this proof the AI can read (no images or notes). Nothing was charged.</Text>
      ) : (
        <>
          {s.overview !== '' && <Text variant="bodyMd">{s.overview}</Text>}
          {SECTIONS.map(sec =>
            s[sec.key].length > 0 ? (
              <View key={sec.key} style={styles.section}>
                <Text variant="labelSm" color="secondary">
                  {sec.title}
                </Text>
                {(s[sec.key] as string[]).map((line, i) => (
                  <Text key={`${sec.key}-${i}`} variant="bodySm">
                    • {line}
                  </Text>
                ))}
              </View>
            ) : null,
          )}
        </>
      )}
      {data.notAnalysed.length > 0 && (
        <View style={styles.section}>
          <Text variant="labelSm" color="secondary">
            Not analysed (open these yourself)
          </Text>
          {data.notAnalysed.map((f, i) => (
            <Text key={`na-${i}`} variant="bodySm" color="secondary">
              {f.fileName}: {f.reason}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm},
  body: {gap: spacing.sm},
  section: {gap: spacing.xs},
});
