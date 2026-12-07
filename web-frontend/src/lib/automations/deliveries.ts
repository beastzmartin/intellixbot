/**
 * Delivery states of an automation "Send a message" step (GET /automation-runs/{run}/steps/{step}/deliveries).
 * The server decides states and whether cost detail is visible; this file only words them.
 */
export interface StepDelivery {
  id: string;
  channel: string;
  recipient: { userId: string; name: string | null } | null;
  state: string;
  status: string;
  isFallback: boolean;
  errorCode: string | null;
  attempts: number;
  sentAt: string | null;
  deliveredAt: string | null;
  billing?: {
    mode: string | null;
    workspaceOwnedChannel: boolean;
    amountMinor: number;
    currency: string | null;
    holdReference: string | null;
    ledgerReference: string | null;
  };
}

export interface StepDeliveries {
  runId: string;
  stepId: string;
  costVisible: boolean;
  deliveries: StepDelivery[];
}

export interface RunStep {
  id: string;
  nodeId: string;
  capability: string;
  status: string;
  failureCode: string | null;
  output: Record<string, unknown> | null;
}

export interface RunView {
  id: string;
  ruleId: string;
  execution: { status: string; failureCode: string | null };
  steps: RunStep[];
}

const STATE_TEXT: Record<string, string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  WAITING_QUIET_HOURS: 'Waiting for quiet hours to end',
  RETRYING: 'Retrying',
  ACCEPTED_BY_PROVIDER: 'Accepted by the provider',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  READ: 'Read',
  FAILED: 'Failed',
  NOT_SENT: 'Not sent',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  NEEDS_REVIEW: 'Needs review: the provider did not confirm',
};

const ERROR_TEXT: Record<string, string> = {
  PLATFORM_CHARGE_NOT_AUTHORIZED: "connect your workspace's own account for this channel",
  PROVIDER_TIMEOUT: 'the provider did not answer in time',
  WORKER_INTERRUPTED: 'sending was interrupted',
  NO_EMAIL_ADDRESS: 'no email address',
  NO_PHONE_NUMBER: 'no phone number',
  RECIPIENT_OPTED_OUT: 'the person opted out',
};

export function deliveryText(d: Pick<StepDelivery, 'state' | 'errorCode' | 'isFallback'>): string {
  const base = STATE_TEXT[d.state] || d.state;
  const why = d.errorCode ? ERROR_TEXT[d.errorCode] || d.errorCode.toLowerCase().replace(/_/g, ' ') : null;
  return `${base}${why && !['DELIVERED', 'READ', 'SENT'].includes(d.state) ? ` (${why})` : ''}${d.isFallback ? ' · fallback' : ''}`;
}

export function deliveryTone(state: string): 'success' | 'warning' | 'destructive' | 'secondary' {
  if (['DELIVERED', 'READ', 'SENT', 'ACCEPTED_BY_PROVIDER'].includes(state)) return 'success';
  if (['FAILED', 'EXPIRED'].includes(state)) return 'destructive';
  if (['NEEDS_REVIEW', 'NOT_SENT', 'RETRYING'].includes(state)) return 'warning';
  return 'secondary';
}

/** Steps whose deliveries can be listed. */
export const isMessageStep = (s: Pick<RunStep, 'capability'>) => s.capability.startsWith('notifications.action.send_message@');
