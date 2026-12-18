/** Display rules for the integrations hub. Health and availability are the server's, never computed here. */
import type {CatalogEntry, Connection, ConnectionHealth} from './schemas';

export type Tone = 'success' | 'warning' | 'danger' | 'neutral';

export function healthView(h: ConnectionHealth | null | undefined): {label: string; tone: Tone} {
  switch (h) {
    case 'HEALTHY':
      return {label: 'Healthy', tone: 'success'};
    case 'DEGRADED':
      return {label: 'Recent failures', tone: 'warning'};
    case 'NEEDS_ATTENTION':
      return {label: 'Needs attention', tone: 'warning'};
    case 'FAILING':
      return {label: 'Failing', tone: 'danger'};
    case 'PAUSED':
      return {label: 'Paused', tone: 'neutral'};
    default:
      return {label: 'Not checked yet', tone: 'neutral'};
  }
}

/** What a catalog card says about the connection state, from server counts only. */
export function catalogState(e: CatalogEntry): {label: string; tone: Tone} {
  if (!e.availability.available) {
    return {label: 'Unavailable', tone: 'neutral'};
  }
  if (e.connectedCount > 0) {
    return healthView(e.health ?? 'UNKNOWN').tone === 'success' ? {label: 'Connected', tone: 'success'} : healthView(e.health);
  }
  if (e.connectionCount > 0) {
    return {label: 'Set up, not active', tone: 'warning'};
  }
  return {label: 'Not connected', tone: 'neutral'};
}

export const CATEGORY_LABEL: Record<string, string> = {CALENDAR: 'Calendar', MESSAGING: 'Messaging', EMAIL: 'Email', AI: 'AI tools'};
export const categoryLabel = (c: string | null | undefined): string => (c ? (CATEGORY_LABEL[c] ?? c) : 'Other');

/** Groups visible catalog entries by category in a stable order. */
export function groupCatalog(entries: ReadonlyArray<CatalogEntry>, query: string): Array<{category: string; items: CatalogEntry[]}> {
  const q = query.trim().toLowerCase();
  const visible = entries.filter(e => e.canView && (q === '' || [e.name, e.vendor, e.summary, ...e.capabilities].some(t => t.toLowerCase().includes(q))));
  const order = ['CALENDAR', 'MESSAGING', 'EMAIL', 'AI'];
  const cats = [...new Set(visible.map(e => e.category))].sort((a, b) => (order.indexOf(a) + 99) % 99 - (order.indexOf(b) + 99) % 99);
  return cats.map(category => ({category, items: visible.filter(e => e.category === category)}));
}

/** Plain consequence of disconnecting, so nobody disconnects blind (A15). */
export function disconnectConsequence(c: Pick<Connection, 'providerKey' | 'scope'>): string {
  switch (c.providerKey) {
    case 'GOOGLE_CALENDAR':
      return 'Task events stop syncing and Google access is revoked. Events already in your Google calendar are not deleted by this app unless you chose that in the calendar settings on the web.';
    case 'WHATSAPP_CLOUD':
      return 'WhatsApp notifications stop using your own number. Depending on the workspace sender mode, they fall back to the platform sender (which may be charged) or are not sent. Your Meta account and templates are not changed.';
    case 'SMTP':
      return 'Email stops using your own mail server. Depending on the sender mode, mail falls back to the platform server or is not sent. The saved password is erased.';
    case 'MCP_CLIENT':
      return 'AI features can no longer call this server’s tools. Pending tool requests will fail. Records on the external server are not deleted.';
    default:
      return 'Stored credentials are erased and the connection stops working. External records are not deleted.';
  }
}

export function activityTone(status: string): Tone {
  return status === 'FAILED' ? 'danger' : status === 'SUCCESS' ? 'success' : 'neutral';
}

export const when = (iso?: string | null): string => (iso ? new Date(iso).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : '—');

/** Integrations the backend does not have; listed so nobody expects them (A3/A9). */
export const NOT_AVAILABLE_YET: ReadonlyArray<string> = [
  'Google Sheets and Drive',
  'Microsoft Outlook and Teams',
  'TallyPrime, Zoho Books and Zoho CRM',
  'Shopify and Razorpay',
  'n8n, Make and custom REST',
  'Incoming and outgoing webhooks',
];
