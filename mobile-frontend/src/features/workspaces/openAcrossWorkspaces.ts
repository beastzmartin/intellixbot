/**
 * Repo units 13–14 — open a destination that may belong to another
 * workspace (inbox tap, push tap, My Work row, search result).
 *
 *  - Same workspace: open through the shared router.
 *  - Another workspace the person still belongs to: ask, then switch
 *    explicitly; the target opens after the new scope is confirmed.
 *  - A workspace no longer in their list (access revoked): a safe message,
 *    no navigation. A deleted or revoked entity in the right workspace is
 *    handled by the destination screen's own denied / not-found state.
 */

import {Alert} from 'react-native';

import type {DeepLinkTarget} from '../../infrastructure/deep-linking';
import {openTarget, setPendingTarget} from '../../navigation/openTarget';
import {decideTap} from '../notifications/logic';

import type {ConfirmedScope, ContextSnapshot} from './types';

import {workspaceContext} from './index';

export function openAcrossWorkspaces(target: DeepLinkTarget | null, scope: ConfirmedScope, snapshot: Pick<ContextSnapshot, 'workspaces'> | null): void {
  const members = new Set((snapshot?.workspaces ?? []).map(w => w.id));
  members.add(scope.workspaceId);
  const decision = decideTap(target, scope.workspaceId, members);
  switch (decision.kind) {
    case 'no-target':
      return;
    case 'not-member':
      Alert.alert('Not available', 'You no longer have access to the workspace this belongs to.');
      return;
    case 'open':
      openTarget(decision.target);
      return;
    case 'switch': {
      const name = snapshot?.workspaces.find(w => w.id === decision.workspaceId)?.name ?? 'another workspace';
      Alert.alert(`Switch to ${name}?`, 'This item belongs to a different workspace. You’ll leave the current one.', [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Switch',
          onPress: () => {
            setPendingTarget(decision.target, decision.workspaceId);
            workspaceContext.switchTo(decision.workspaceId);
          },
        },
      ]);
    }
  }
}
