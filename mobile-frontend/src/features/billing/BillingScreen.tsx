/**
 * Account → Billing (read-only).
 *
 * Personal workspaces: the free personal plan, its limits and features.
 * Business workspaces: subscription status, modules and seats, wallet,
 * AI credits, open orders, invoices and receipts. Every change (buying,
 * paying, seats, billing details) happens on the web; the screen says so.
 */

import React from 'react';
import {StyleSheet, View} from 'react-native';

import {useCapability} from '../../access/usePermission';
import {useScopedQuery} from '../../api/scoped';
import {Text} from '../../design/components/Text';
import {spacing} from '../../design/theme';
import {Group, Message, Page, Row, Skeleton} from '../account/ui';
import {fetchWorkspaceAiBilling} from '../ai/api/aiApi';
import {useScope} from '../workspaces';

import {loadModularBilling, loadPlanBilling} from './api';
import {dateOnly, formatMinor, limitLine, renewalLine, seatsLine, statusOf} from './logic';

export function BillingScreen(): React.JSX.Element {
  const scope = useScope();
  // 'billing.read' (access/capabilities.ts): billing.view | billing.manage; personal workspaces always see their free plan.
  const canView = useCapability('billing.read', scope) === 'allowed';

  const plan = useScopedQuery({scope, key: ['billing', 'plan'], enabled: canView, load: signal => loadPlanBilling(scope, signal)});
  const modular = useScopedQuery({
    scope,
    key: ['billing', 'modular'],
    enabled: canView && !scope.isPersonal,
    load: signal => loadModularBilling(scope, signal),
  });
  const ai = useScopedQuery({scope, key: ['billing', 'ai'], enabled: canView, load: signal => fetchWorkspaceAiBilling(scope, signal)});

  if (!canView) {
    return (
      <Page>
        <Message tone="neutral" text="Your role in this workspace doesn’t include billing. Ask the workspace owner if you need it." />
      </Page>
    );
  }

  const refreshing = plan.refreshing || modular.refreshing || ai.refreshing;
  const onRefresh = (): void => {
    plan.refresh();
    modular.refresh();
    ai.refresh();
  };

  if (plan.status === 'loading' && plan.data == null) {
    return (
      <Page>
        <Skeleton rows={6} />
      </Page>
    );
  }

  const p = plan.data;
  const m = modular.data;
  const sub = m?.subscription ?? p?.subscription ?? null;
  const status = sub ? statusOf(sub.status) : null;
  const invoices = (m?.invoices.length ? m.invoices : p?.invoices) ?? [];
  const openOrders = (m?.orders ?? []).filter(o => ['PENDING', 'UNDER_REVIEW'].includes(o.status.toUpperCase()));
  const planError = plan.error;

  return (
    <Page onRefresh={onRefresh} refreshing={refreshing}>
      {planError != null && <Message tone="warning" text={planError} />}

      {scope.isPersonal ? (
        <Group title="Plan" footer="Personal workspaces are always free: no subscription, payment method or renewal. Create a business workspace on the web for a team and paid modules.">
          <Row label="Free personal plan" status={{tone: 'success', label: 'Free forever'}} />
        </Group>
      ) : (
        sub != null &&
        status != null && (
          <Group title="Subscription" footer="To buy modules, change seats, pay or update billing details, open Billing on the web.">
            <Row label={sub.planName ?? 'Subscription'} detail={renewalLine(sub)} status={status} />
            {sub.access === 'READ_ONLY' && <Row label="Read-only until a payment is confirmed" detail="Your data is kept." />}
            {sub.access === 'BLOCKED' && <Row label="Access is paused" detail="Billing stays open so you can restore it on the web." />}
          </Group>
        )
      )}

      {openOrders.length > 0 && (
        <Group title="Waiting for payment">
          {openOrders.map(o => (
            <Row
              key={o.id}
              label={formatMinor(o.amountMinor, o.currency)}
              detail={`Placed ${dateOnly(o.createdAt)}`}
              status={statusOf(o.status)}
            />
          ))}
        </Group>
      )}

      {m != null && m.items.length > 0 && (
        <Group title="Modules and seats">
          {m.items.map(i => (
            <Row key={i.code} label={i.name} detail={`${seatsLine(i.assigned, i.seats)} · ${formatMinor(i.cycleAmountMinor, i.currency)} per ${(m.subscription.billingCycle ?? 'MONTHLY').toUpperCase() === 'YEARLY' ? 'year' : 'month'}`} status={statusOf(i.status)} />
          ))}
        </Group>
      )}

      {p != null && p.usage.length > 0 && (
        <Group title="Limits and usage">
          {p.usage.map(u => (
            <Row key={u.key} label={`${u.name}${u.monthly ? ' this month' : ''}`} detail={limitLine(u.used, u.limit)} status={u.limit != null && u.used >= u.limit ? {tone: 'warning', label: 'Limit reached'} : null} />
          ))}
        </Group>
      )}

      {p != null && p.modules.some(x => x.included) && (
        <Group title="Included features">
          <View style={styles.wrap}>
            <Text variant="bodySm" color="secondary">
              {p.modules
                .filter(x => x.included)
                .map(x => x.name)
                .join(' · ')}
            </Text>
          </View>
        </Group>
      )}

      {!scope.isPersonal && p != null && p.wallets.length > 0 && (
        <Group title="Wallet" footer="Money in the wallet is separate from AI credits.">
          {p.wallets.map(w => (
            <Row key={w.kind} label={w.kind === 'CASH' ? 'Money' : w.kind === 'PREPAID' ? 'Prepaid credits' : w.kind === 'PROMO' ? 'Promotional credits' : w.kind} detail={formatMinor(w.balanceMinor, w.currency)} />
          ))}
        </Group>
      )}

      {ai.data != null && (
        <Group title="AI credits">
          <Row label="Credit balance" detail={ai.data.creditBalanceInr != null ? `₹${ai.data.creditBalanceInr.toFixed(2)}` : ai.data.creditBalanceUsd != null ? `$${ai.data.creditBalanceUsd.toFixed(2)}` : '—'} />
          {ai.data.monthRequests != null && <Row label="Requests this month" detail={String(ai.data.monthRequests)} />}
          {ai.data.voiceMinutesRemaining != null && <Row label="Voice minutes left" detail={String(ai.data.voiceMinutesRemaining)} />}
        </Group>
      )}

      {!scope.isPersonal && (
        <Group title="Invoices" footer={invoices.length ? 'Download invoices and receipts from Billing on the web.' : null}>
          {invoices.length === 0 ? (
            <Row label="No invoices yet" />
          ) : (
            invoices.slice(0, 20).map(inv => (
              <Row key={inv.id} label={inv.invoiceNumber ?? 'Invoice'} detail={`${formatMinor(inv.amountCents, inv.currency)} · ${dateOnly(inv.issuedAt)}`} status={statusOf(inv.status)} />
            ))
          )}
        </Group>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  wrap: {paddingHorizontal: spacing.base, paddingVertical: spacing.sm},
});
