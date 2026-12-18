/**
 * More → Workspace administration → Alerts & wallet (Notification Command Center, DEC-351).
 *
 * The operational controls an administrator needs away from a desk: what needs attention, wallet and
 * notification spend, the low-balance alert, which sender carries WhatsApp and email, channel health and
 * recent failures. Every section and action is decided by the server (permission-safe overview); this screen
 * only hides what came back empty. Recharging and the full rule/template editors stay on the web.
 */

import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {useState} from 'react';
import {StyleSheet, View} from 'react-native';

import {useCapability} from '../../access/usePermission';
import {invalidateScoped, useScopedQuery} from '../../api/scoped';
import {SheetModal} from '../../components/forms';
import {ConfirmActionSheet} from '../../design/components/ActionMenuSheet';
import {Text} from '../../design/components/Text';
import {TextField} from '../../design/components/TextField';
import {spacing} from '../../design/theme';
import type {MoreStackParamList} from '../../navigation/types';
import {ActionSheet, Group, Message, Page, Row, RowAction, Skeleton, type SheetItem} from '../account/ui';
import {useScope} from '../workspaces';

import {loadOverview, loadRecentFailures, loadSenderModes, loadWalletAlert, setLowBalanceThreshold, setSenderMode, setSpendPaused} from './api';
import {deliveryDetail, deliveryErrorLabel, eventLabel, formatMoney, officialStatus, modeMayCharge, parseAmount, routeLabel, SENDER_LABEL, topActions, visibleSections} from './logic';
import type {ChannelModes, SenderMode} from './schemas';

type Pending =
  | {kind: 'mode'; channel: 'EMAIL' | 'WHATSAPP'; mode: SenderMode; modes: ChannelModes}
  | {kind: 'pause'}
  | null;

export function NotificationCommandCenterScreen(): React.JSX.Element {
  const scope = useScope();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const canSeeLogs = useCapability('notifications.logs') === 'allowed';
  const overview = useScopedQuery({scope, key: ['ncc', 'overview'], enabled: !scope.isPersonal, load: s => loadOverview(scope, s)});
  const o = overview.data;
  const sections = o ? visibleSections(o) : null;
  const modes = useScopedQuery({scope, key: ['ncc', 'modes'], enabled: Boolean(sections?.senders), load: s => loadSenderModes(scope, s)});
  const alert = useScopedQuery({scope, key: ['ncc', 'alert'], enabled: Boolean(sections?.wallet), load: s => loadWalletAlert(scope, s)});
  const failures = useScopedQuery({scope, key: ['ncc', 'failures'], enabled: Boolean(sections?.failures), load: s => loadRecentFailures(scope, s)});

  const [picker, setPicker] = useState<'EMAIL' | 'WHATSAPP' | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [thresholdOpen, setThresholdOpen] = useState(false);
  const [thresholdText, setThresholdText] = useState('');
  const [thresholdError, setThresholdError] = useState<string | null>(null);

  const refreshAll = (): void => {
    invalidateScoped(['ncc'], scope);
    overview.refresh();
    modes.refresh();
    alert.refresh();
    failures.refresh();
  };

  /** One write at a time; the screen shows the server's answer, never an optimistic one. */
  const write = async (fn: () => Promise<{result: {ok: boolean; error?: {message?: string}}; stillCurrent: boolean}>, success: string): Promise<boolean> => {
    if (busy) {
      return false;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const {result, stillCurrent} = await fn();
      if (!stillCurrent) {
        return false;
      }
      if (!result.ok) {
        setError(result.error?.message ?? 'That did not work. Try again.');
        return false;
      }
      setDone(success);
      refreshAll();
      return true;
    } finally {
      setBusy(false);
    }
  };

  if (scope.isPersonal) {
    return (
      <Page>
        <Message tone="neutral" text="Personal workspaces have no shared wallet or messaging senders. Switch to a business workspace to manage them." />
      </Page>
    );
  }
  if (overview.status === 'loading' && o == null) {
    return (
      <Page>
        <Skeleton rows={8} />
      </Page>
    );
  }
  if (o == null) {
    return (
      <Page onRefresh={overview.refresh} refreshing={overview.refreshing}>
        <Message tone={overview.status === 'denied' ? 'neutral' : 'warning'} text={overview.status === 'denied' ? 'Your role does not include notification, billing or integration administration.' : overview.error ?? 'Could not load. Pull to try again.'} />
      </Page>
    );
  }

  const f = o.financial;
  const ch = o.channels;
  const m = modes.data;
  const a = alert.data;
  const actions = topActions(o);
  const spend = f?.notificationSpend ?? null;

  const modeItems = (channel: 'EMAIL' | 'WHATSAPP'): SheetItem[] => {
    const cm = m ? (channel === 'EMAIL' ? m.email : m.whatsapp) : null;
    if (cm == null) {
      return [];
    }
    return cm.options
      .filter(opt => opt.available && opt.mode !== cm.route?.mode)
      .map(opt => ({
        label: SENDER_LABEL[opt.mode],
        ...(modeMayCharge(cm, opt.mode) && cm.officialRate ? {detail: `Official messages cost ${formatMoney(cm.officialRate.amountMinor, cm.officialRate.currency)} each after the plan allowance`} : {}),
        onPress: () => {
          setPicker(null);
          if (modeMayCharge(cm, opt.mode)) {
            setPending({kind: 'mode', channel, mode: opt.mode, modes: cm});
          } else {
            void write(() => setSenderMode(scope, {channel, mode: opt.mode}), `${channel === 'EMAIL' ? 'Email' : 'WhatsApp'} sender changed.`);
          }
        },
      }));
  };

  return (
    <Page onRefresh={refreshAll} refreshing={overview.refreshing}>
      {error != null && <Message tone="danger" text={error} />}
      {done != null && <Message tone="success" text={done} />}

      <Group title="Needs attention">
        {actions.length === 0 ? (
          <Row icon="shield" label="Nothing needs attention" />
        ) : (
          actions.map(item => (
            <Row key={item.code} label={item.title} detail={item.detail} status={{tone: item.severity === 'critical' ? 'danger' : item.severity === 'warning' ? 'warning' : 'neutral', label: item.severity === 'critical' ? 'Urgent' : item.severity === 'warning' ? 'Warning' : 'Info'}} />
          ))
        )}
      </Group>

      {f != null && (
        <Group title="Wallet" footer="Recharge and the full ledger are in Billing on the web. Promotional credits are spent first.">
          <Row label="Spendable now" detail={`${formatMoney(f.balances.totalMinor, f.currency)} total, ${formatMoney(f.reservedMinor, f.currency)} reserved for sends in progress`} trailing={<Text variant="labelMd">{formatMoney(f.availableMinor, f.currency)}</Text>} />
          <Row
            label="Notification spend this month"
            detail={spend?.monthlyBudgetMinor != null ? `Budget ${formatMoney(spend.monthlyBudgetMinor, f.currency)}, ${formatMoney(spend.monthlyRemainingMinor ?? 0, f.currency)} left` : 'No monthly budget'}
            trailing={<Text variant="labelMd">{formatMoney(spend?.monthlyUsedMinor ?? 0, f.currency)}</Text>}
          />
          <Row label="Wallet runway" detail={f.runway.days == null ? f.runway.basis : 'Based on the last 14 days of settled spend'} trailing={<Text variant="labelMd">{f.runway.days == null ? '—' : `${f.runway.days} days`}</Text>} />
          <Row
            label="Paid official messages"
            detail={spend?.paused === true ? spend.pausedReason ?? 'Paused: in-app notifications and your own accounts keep working' : 'On while the wallet and budget allow'}
            status={{tone: spend?.paused === true ? 'warning' : 'success', label: spend?.paused === true ? 'Paused' : 'On'}}
            trailing={
              o.access.billingManage ? (
                <RowAction
                  label={spend?.paused === true ? 'Resume' : 'Pause'}
                  disabled={busy}
                  onPress={() => (spend?.paused === true ? void write(() => setSpendPaused(scope, false), 'Notification spending resumed.') : setPending({kind: 'pause'}))}
                />
              ) : undefined
            }
          />
          <Row
            label="Low-balance alert"
            detail={a == null ? 'Loading…' : a.enabled ? `When the total balance falls to ${formatMoney(a.thresholdMinor, a.currency)}` : 'Off'}
            status={a?.state === 'TRIGGERED' ? {tone: 'danger', label: 'Balance is at or below it'} : a?.state === 'ARMED' ? {tone: 'success', label: 'Armed'} : null}
            trailing={
              o.access.billingManage && a != null ? (
                <RowAction
                  label="Edit"
                  disabled={busy}
                  onPress={() => {
                    setThresholdText(a.thresholdMinor == null ? '' : String(a.thresholdMinor / 100));
                    setThresholdError(null);
                    setThresholdOpen(true);
                  }}
                />
              ) : undefined
            }
          />
        </Group>
      )}

      {sections?.senders === true && (
        <Group title="Senders" footer="Your own accounts are never charged by Intellix.Bot. The official sender is paid from the wallet, authorized before each message.">
          {(['WHATSAPP', 'EMAIL'] as const).map(channel => {
            const cm = m ? (channel === 'EMAIL' ? m.email : m.whatsapp) : null;
            const r = routeLabel(cm?.route ?? null);
            const canChange = m?.canManage === true && modeItems(channel).length > 0;
            return (
              <Row
                key={channel}
                label={channel === 'EMAIL' ? 'Email sender' : 'WhatsApp sender'}
                detail={cm?.route?.primary === 'NONE' ? cm.route.blockedReason ?? null : null}
                status={{tone: r.tone, label: r.label}}
                trailing={canChange ? <RowAction label="Change" disabled={busy} onPress={() => setPicker(channel)} /> : undefined}
              />
            );
          })}
        </Group>
      )}

      {ch != null && (
        <Group title="Channel health">
          <Row label="Your WhatsApp number" status={ch.whatsapp.workspace == null ? {tone: 'neutral', label: 'Not connected'} : {tone: ch.whatsapp.workspace.status === 'CONNECTED' ? 'success' : 'danger', label: ch.whatsapp.workspace.status === 'CONNECTED' ? 'Connected' : 'Needs attention'}} detail={ch.whatsapp.workspace?.lastError ?? (ch.whatsapp.workspace ? `${ch.whatsapp.workspace.templates.approved} approved templates, ${ch.whatsapp.workspace.mappedEvents} notifications mapped` : null)} />
          <Row label="Official WhatsApp" status={officialStatus(ch.whatsapp.official)} />
          <Row label="Your SMTP server" status={ch.email.workspace == null ? {tone: 'neutral', label: 'Not connected'} : {tone: ch.email.workspace.status === 'CONNECTED' ? 'success' : 'danger', label: ch.email.workspace.status === 'CONNECTED' ? 'Connected' : 'Needs attention'}} />
          <Row label="Official email" status={officialStatus(ch.email.official)} />
          <Row label="Push" status={{tone: ch.mobilePush.enabled && ch.mobilePush.configured ? 'success' : 'neutral', label: ch.mobilePush.enabled && ch.mobilePush.configured ? 'Available' : 'Not set up'}} />
        </Group>
      )}

      {o.delivery != null && (
        <Group title={`Last ${o.delivery.windowDays} days`} footer="Accepted means handed to the provider; delivered means a receipt came back.">
          <Row label="Success rate" detail={o.delivery.successRate ? `${o.delivery.successRate.numerator} of ${o.delivery.successRate.denominator} with a final provider outcome` : 'Nothing reached a provider yet'} trailing={<Text variant="labelMd">{o.delivery.successRate ? `${(o.delivery.successRate.value * 100).toFixed(1)} %` : '—'}</Text>} />
          <Row label="Delivered / accepted / failed" trailing={<Text variant="labelMd">{`${o.delivery.confirmedDelivered} / ${o.delivery.providerAccepted} / ${o.delivery.failed}`}</Text>} />
        </Group>
      )}

      {sections?.failures === true && (
        <Group title="Recent failures" footer="Open the delivery center to see every delivery and retry failed ones.">
          {failures.data == null ? (
            <Row label={failures.status === 'loading' ? 'Loading…' : 'Could not load failures'} />
          ) : failures.data.items.length === 0 ? (
            <Row icon="shield" label="No failed deliveries" />
          ) : (
            failures.data.items.map(d => <Row key={d.id} label={eventLabel(d.eventKey)} detail={deliveryDetail(d.channel, d.recipientMasked, d.createdAt)} status={{tone: 'danger', label: deliveryErrorLabel(d.errorCode)}} />)
          )}
          {canSeeLogs && <RowAction label="Open delivery center" onPress={() => navigation.navigate('NotificationDeliveries', {status: 'FAILED'})} />}
          {canSeeLogs && <RowAction label="Notification analytics" onPress={() => navigation.navigate('NotificationAnalytics')} />}
        </Group>
      )}

      <ActionSheet visible={picker != null} title={picker === 'EMAIL' ? 'Email sender' : 'WhatsApp sender'} items={picker ? modeItems(picker) : []} onClose={() => setPicker(null)} />

      <ConfirmActionSheet
        visible={pending?.kind === 'mode'}
        title="This sender can charge the wallet"
        summary={
          pending?.kind === 'mode' && pending.modes.officialRate
            ? `Official messages cost ${formatMoney(pending.modes.officialRate.amountMinor, pending.modes.officialRate.currency)} each once the plan allowance is used. Each one is authorized against the wallet before it is sent.${m?.canAuthorizeCharges === true ? '' : ' You need billing management rights to turn this on.'}`
            : null
        }
        confirmLabel="Use this sender"
        busy={busy}
        onConfirm={async () => {
          if (pending?.kind !== 'mode') {
            return;
          }
          const ok = await write(() => setSenderMode(scope, {channel: pending.channel, mode: pending.mode, acknowledgeCharges: true}), `${pending.channel === 'EMAIL' ? 'Email' : 'WhatsApp'} sender changed.`);
          if (ok) {
            setPending(null);
          }
        }}
        onClose={() => setPending(null)}
      />

      <ConfirmActionSheet
        visible={pending?.kind === 'pause'}
        title="Pause notification spending?"
        summary="Paid official email and WhatsApp messages will not be sent until you resume. In-app notifications and your own accounts keep working."
        confirmLabel="Pause spending"
        destructive
        busy={busy}
        onConfirm={async () => {
          const ok = await write(() => setSpendPaused(scope, true), 'Notification spending paused.');
          if (ok) {
            setPending(null);
          }
        }}
        onClose={() => setPending(null)}
      />

      <SheetModal
        visible={thresholdOpen}
        title="Low-balance alert"
        onClose={() => setThresholdOpen(false)}
        actionLabel="Save"
        busy={busy}
        onAction={() => {
          const minor = thresholdText.trim() === '' ? null : parseAmount(thresholdText);
          if (thresholdText.trim() !== '' && minor == null) {
            setThresholdError('Enter an amount like 500 or 499.50, or leave it empty to turn the alert off.');
            return;
          }
          void write(() => setLowBalanceThreshold(scope, minor), minor == null ? 'Low-balance alert turned off.' : 'Low-balance alert saved.').then(ok => {
            if (ok) {
              setThresholdOpen(false);
            }
          });
        }}
      >
        <View style={styles.sheetBody}>
          <TextField
            label={`Alert when the total balance falls to (${a?.currency ?? f?.currency ?? 'INR'})`}
            value={thresholdText}
            onChangeText={setThresholdText}
            keyboardType="decimal-pad"
            placeholder="Off"
            error={thresholdError}
            hint="Compared with cash, prepaid and promotional credits together. You get one alert per drop; it re-arms after a recharge."
          />
        </View>
      </SheetModal>
    </Page>
  );
}

const styles = StyleSheet.create({
  sheetBody: {padding: spacing.lg, gap: spacing.md},
});
