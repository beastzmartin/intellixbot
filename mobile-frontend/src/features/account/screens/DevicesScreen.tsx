/**
 * Devices and sessions (GET /auth/sessions, covering web and mobile). The
 * current session is the one the server marks isCurrent from the authenticated
 * session id; rows are never merged. The list changes only after the server
 * answers. Ending the current session goes through the session manager, which
 * clears tokens, caches and the realtime connection.
 */

import React, {useState} from 'react';
import {Alert, Pressable, StyleSheet, View} from 'react-native';

import type {SessionRow} from '../../../api/responses';
import {ScreenState} from '../../../design/components/ScreenState';
import {useTheme} from '../../../design/theme';
import {sessionEntryPoints} from '../../../session';
import {loadSessions, revokeOtherSessions, revokeSession} from '../api';
import {useAction, useResource} from '../hooks';
import {describeSession, formatWhen, METHOD_LABEL} from '../logic';
import {logoutEverywhere} from '../security';
import {ActionSheet, Group, Message, Page, Row, RowAction, Skeleton, type SheetItem} from '../ui';

import {confirmSignOut} from './AccountHomeScreen';

export function sessionLines(s: SessionRow): string {
  const view = describeSession(s);
  const method = s.authMethods?.[0] != null ? METHOD_LABEL[s.authMethods[0]] : null;
  return [
    view.detail,
    `Last active ${formatWhen(String(s.lastActivityAt))}`,
    `Signed in ${formatWhen(String(s.createdAt))}${method != null ? ` · ${method}` : ''}`,
    s.ipAddress != null && s.ipAddress !== '' ? `IP ${s.ipAddress}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function DevicesScreen(): React.JSX.Element {
  const tokens = useTheme();
  const sessions = useResource(() => loadSessions());
  const action = useAction();
  const [menu, setMenu] = useState<{title: string; items: SheetItem[]} | null>(null);

  if (sessions.data == null) {
    return sessions.error != null ? <ScreenState kind={sessions.error.kind} message={sessions.error.message} onRetry={() => void sessions.reload()} /> : <Skeleton rows={3} />;
  }
  const current = sessions.data.find(s => s.isCurrent);
  const others = sessions.data.filter(s => !s.isCurrent);
  const count = `${others.length} other ${others.length === 1 ? 'session' : 'sessions'}`;

  const confirm = (title: string, message: string, button: string, run: () => void): void =>
    Alert.alert(title, message, [
      {text: 'Cancel', style: 'cancel'},
      {text: button, style: 'destructive', onPress: run},
    ]);

  const signOutOne = (s: SessionRow): void => {
    const view = describeSession(s);
    confirm(`Sign out ${view.title}?`, `Only this session ends (last active ${formatWhen(String(s.lastActivityAt))}). It will need to sign in again.`, 'Sign out', () =>
      void action.run(
        'Sign out a session',
        view.title,
        async () => {
          const r = await revokeSession(s.id);
          // 401/404 for an already-ended session: the refreshed list is the answer.
          if (!r.ok) {
            await sessions.reload();
          }
          return r;
        },
        async () => {
          await sessions.reload();
          action.setNotice({tone: 'success', text: `${view.title} was signed out.`});
        },
      ),
    );
  };

  const signOutOthers = (): void =>
    confirm('Sign out all other devices?', `${count}, on web and mobile, will need to sign in again. This device stays signed in.`, 'Sign out others', () =>
      void action.run('Sign out all other devices', 'Your other sessions', revokeOtherSessions, async () => {
        await sessions.reload();
        action.setNotice({tone: 'success', text: 'Your other devices were signed out.'});
      }),
    );

  const signOutAll = (): void =>
    confirm('Sign out everywhere?', `Every session, including this one and ${count}, will need to sign in again.`, 'Sign out everywhere', () =>
      void action.run('Sign out everywhere', 'All your sessions', logoutEverywhere, async () => {
        // The server confirmed; this device's session is already revoked.
        await sessionEntryPoints.endSession({revokeServer: false});
      }),
    );

  const allItems: SheetItem[] = [
    ...(others.length > 0 ? [{label: 'Sign out all other devices', detail: `Ends ${count}`, destructive: true, onPress: signOutOthers}] : []),
    {label: 'Sign out this device', detail: 'Ends only this session', destructive: true, onPress: confirmSignOut},
    {label: 'Sign out everywhere', detail: 'Ends every session, this one included', destructive: true, onPress: signOutAll},
  ];

  const more = (title: string, items: SheetItem[]): React.JSX.Element => (
    <Pressable accessibilityRole="button" accessibilityLabel={`More actions for ${title}`} disabled={action.busy != null} onPress={() => setMenu({title, items})} style={styles.more}>
      {[0, 1, 2].map(i => (
        <View key={i} style={[styles.dot, {backgroundColor: tokens.textSecondary}]} />
      ))}
    </Pressable>
  );

  return (
    <Page refreshing={sessions.refreshing} onRefresh={sessions.refresh}>
      {sessions.error != null && <Message tone="danger" text="Couldn’t refresh. This list may be out of date." />}
      <Group title="This device">
        {current != null ? (
          <Row
            icon={describeSession(current).kind === 'phone' ? 'phone' : 'computer'}
            label={describeSession(current).title}
            detail={sessionLines(current)}
            status={{tone: 'success', label: 'Current session'}}
            trailing={more('this device', [{label: 'Sign out this device', destructive: true, onPress: confirmSignOut}])}
          />
        ) : (
          <Row label="This session isn’t in the list" detail="Pull to refresh." />
        )}
      </Group>

      <Group title={`Other sessions (${others.length})`} footer={others.length > 0 ? 'Sign out anything you don’t recognise, then change your password.' : null}>
        {others.length === 0 ? (
          <Row label="No other devices are signed in" />
        ) : (
          others.map(s => {
            const view = describeSession(s);
            return (
              <Row
                key={s.id}
                icon={view.kind === 'phone' ? 'phone' : 'computer'}
                label={view.title}
                detail={sessionLines(s)}
                trailing={more(view.title, [{label: 'Sign out this session', destructive: true, onPress: () => signOutOne(s)}])}
              />
            );
          })
        )}
      </Group>

      <Message tone={action.notice?.tone ?? 'neutral'} text={action.notice?.text ?? null} />
      <View style={styles.end}>
        <RowAction label="Sign out options" disabled={action.busy != null} onPress={() => setMenu({title: 'Sign out', items: allItems})} />
      </View>

      <ActionSheet visible={menu != null} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} />
    </Page>
  );
}

const styles = StyleSheet.create({
  more: {width: 44, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 3},
  dot: {width: 4, height: 4, borderRadius: 2},
  end: {alignItems: 'center'},
});
