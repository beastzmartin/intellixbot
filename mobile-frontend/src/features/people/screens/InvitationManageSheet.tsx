/**
 * Repo unit 16 — manage one sent invitation: edit (PATCH /invitations/{id}),
 * extend (POST …/extend), retry a failed delivery (POST …/retry), and share
 * the reissued link through the system share sheet. Revoke stays on the list.
 * The share URL is used once for Share and never displayed or stored.
 */

import React, {useState} from 'react';
import {Share} from 'react-native';

import {useCapability} from '../../../access/usePermission';
import type {SentInvitation} from '../../../api/responses';
import {invalidateScoped} from '../../../api/scoped';
import {ActionSheetModal as SheetModal, ChipGroup as Chips} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {TextField as Field} from '../../../design/components/TextField';
import type {ConfirmedScope} from '../../workspaces/types';
import {extendInvitation, retryInvitation, updateInvitation} from '../api';
import {peopleError} from '../logic';

export function InvitationManageSheet({scope, invitation, onClose, onChanged}: {scope: ConfirmedScope; invitation: SentInvitation; onClose: () => void; onChanged: () => void}): React.JSX.Element {
  const canEdit = useCapability('invitations.edit', scope) === 'allowed';
  const canExtend = useCapability('invitations.extend', scope) === 'allowed';
  const [name, setName] = useState(invitation.fullName ?? '');
  const [message, setMessage] = useState('');
  const [days, setDays] = useState<'3' | '7' | '14'>('7');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{tone: 'danger' | 'success'; text: string} | null>(null);

  const finish = (ok: string | null): void => {
    invalidateScoped(['invitations'], scope);
    onChanged();
    if (ok != null) {
      setFeedback({tone: 'success', text: ok});
    }
  };

  const guard = async <T,>(work: () => Promise<{result: {ok: true; data: T} | {ok: false; isNetworkError: boolean; problem: {code?: string | undefined; detail?: string | undefined}}; stillCurrent: boolean}>): Promise<T | null> => {
    if (busy) {
      return null;
    }
    setBusy(true);
    setFeedback(null);
    const r = await work();
    setBusy(false);
    if (!r.stillCurrent) {
      return null;
    }
    if (!r.result.ok) {
      setFeedback({
        tone: 'danger',
        text: r.result.isNetworkError ? 'You are offline.' : peopleError(r.result.problem.code, r.result.problem.detail),
      });
      return null;
    }
    return r.result.data;
  };

  const failed = invitation.status === 'FAILED' || invitation.deliveryStatus === 'FAILED';
  return (
    <SheetModal visible title="Manage invitation" onClose={onClose}>
      {feedback != null && (
        <Text variant="bodySm" color={feedback.tone} accessibilityLiveRegion="polite">
          {feedback.text}
        </Text>
      )}
      {canEdit && (
        <>
          <Field label="Name" value={name} onChangeText={setName} />
          <Field label="Personal message (optional)" value={message} onChangeText={setMessage} multiline />
          <Button
            label="Save changes"
            variant="secondary"
            loading={busy}
            disabled={name.trim().length < 2}
            onPress={() =>
              void guard(() => updateInvitation(scope, invitation.id, {fullName: name.trim(), ...(message.trim() !== '' ? {personalMessage: message.trim()} : {})})).then(d => d != null && finish('Invitation updated.'))
            }
          />
        </>
      )}
      {canExtend && (
        <>
          <Chips label="Extend by" options={[{value: '3', label: '3 days'}, {value: '7', label: '7 days'}, {value: '14', label: '14 days'}]} value={days} onChange={setDays} />
          <Button label="Extend" variant="secondary" loading={busy} onPress={() => void guard(() => extendInvitation(scope, invitation.id, Number(days))).then(d => d != null && finish(`Valid until ${new Date(d.expiresAt).toLocaleDateString()}.`))} />
        </>
      )}
      {canExtend && (
        <Button
          label={failed ? 'Retry delivery' : 'Send again and share link'}
          loading={busy}
          onPress={() =>
            void guard(() => retryInvitation(scope, invitation.id)).then(async d => {
              if (d == null) {
                return;
              }
              finish(null);
              if (d.inviteUrl != null) {
                // Reissuing replaces the old link; share only on this explicit action.
                await Share.share({message: `Join ${scope.workspaceName}: ${d.inviteUrl}`});
              }
            })
          }
        />
      )}
      {!canEdit && !canExtend && (
        <Text variant="bodySm" color="muted">
          You can view this invitation but not change it.
        </Text>
      )}
    </SheetModal>
  );
}
