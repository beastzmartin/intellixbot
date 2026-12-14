import type { AssistantInteractivePayload } from './whatsapp-assistant.types';

/** Limits of WhatsApp interactive messages (Meta Cloud API). A message that does not fit is sent as plain text. */
export const INTERACTIVE_LIMITS = {
  buttonBody: 1024,
  listBody: 4096,
  header: 60,
  footer: 60,
  buttons: 3,
  rows: 10,
  buttonTitle: 20,
  rowTitle: 24,
  rowDescription: 72,
  id: 256,
} as const;

const size = (s: string): number => [...s].length;
const cut = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return size(t) > max
    ? `${[...t]
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : t;
};

/** A bold first line becomes the header. One that does not fit stays in the body: nothing is cut off. */
function headed(text: string): { header?: string; body: string } {
  const [first, ...rest] = text.split('\n');
  const title = first.match(/^\*([^*]+)\*$/)?.[1].trim();
  const body = rest.join('\n').trim();
  return title && body && size(title) <= INTERACTIVE_LIMITS.header
    ? { header: title, body }
    : { body: text };
}

/**
 * The provider's `interactive` object, or null when this message cannot be shown that way. Callers then send the
 * text version, which says the same with numbers. Ids are opaque to WhatsApp and carry no authority by themselves.
 */
export function toInteractive(p: AssistantInteractivePayload): Record<string, unknown> | null {
  const { header, body } = headed(p.bodyText.trim());
  if (!body) return null;
  const frame = {
    ...(header ? { header: { type: 'text', text: header } } : {}),
    body: { text: body },
    ...(p.footer ? { footer: { text: cut(p.footer, INTERACTIVE_LIMITS.footer) } } : {}),
  };
  if (p.kind === 'LINK') {
    if (!p.link?.title || !/^https:\/\//.test(p.link.url)) return null;
    if (size(body) > INTERACTIVE_LIMITS.buttonBody) return null;
    return {
      type: 'cta_url',
      ...frame,
      action: {
        name: 'cta_url',
        parameters: {
          display_text: cut(p.link.title, INTERACTIVE_LIMITS.buttonTitle),
          url: p.link.url,
        },
      },
    };
  }
  const ids = new Set(p.options.map((o) => o.id));
  if (!p.options.length || ids.size !== p.options.length) return null;
  if (p.options.some((o) => !o.id || size(o.id) > INTERACTIVE_LIMITS.id || !o.title.trim()))
    return null;
  const long = size(body) > INTERACTIVE_LIMITS.buttonBody;
  if (p.kind === 'BUTTONS' && !long) {
    if (p.options.length > INTERACTIVE_LIMITS.buttons) return null;
    return {
      type: 'button',
      ...frame,
      action: {
        buttons: p.options.map((o) => ({
          type: 'reply',
          reply: { id: o.id, title: cut(o.title, INTERACTIVE_LIMITS.buttonTitle) },
        })),
      },
    };
  }
  if (p.options.length > INTERACTIVE_LIMITS.rows || size(body) > INTERACTIVE_LIMITS.listBody)
    return null;
  const open = p.listButton || 'Choose';
  const sections: Array<{ title: string; rows: Array<Record<string, string>> }> = [];
  for (const o of p.options) {
    const title = cut(o.section || open, INTERACTIVE_LIMITS.rowTitle);
    if (sections[sections.length - 1]?.title !== title) sections.push({ title, rows: [] });
    sections[sections.length - 1].rows.push({
      id: o.id,
      title: cut(o.title, INTERACTIVE_LIMITS.rowTitle),
      ...(o.description
        ? { description: cut(o.description, INTERACTIVE_LIMITS.rowDescription) }
        : {}),
    });
  }
  return {
    type: 'list',
    ...frame,
    action: { button: cut(open, INTERACTIVE_LIMITS.buttonTitle), sections },
  };
}

/** Definite answers that the message type or its content was not accepted: nothing was sent, so text may follow. */
export const INTERACTIVE_REFUSED: ReadonlySet<string> = new Set([
  'HTTP_400',
  'HTTP_404',
  'HTTP_415',
  'HTTP_422',
  'HTTP_501',
  'META_100',
  'META_131008',
  'META_131009',
  'META_131051',
]);

/** The provider does not know this type of message at all, as opposed to not liking one of them. */
export const INTERACTIVE_UNSUPPORTED: ReadonlySet<string> = new Set([
  'HTTP_404',
  'HTTP_415',
  'HTTP_501',
  'META_131051',
]);
