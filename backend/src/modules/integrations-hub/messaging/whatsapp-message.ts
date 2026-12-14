import type { AssistantInteractivePayload } from './whatsapp-assistant.types';

/** Limits of WhatsApp interactive messages (Meta Cloud API). A longer body is sent as plain text instead. */
export const INTERACTIVE_LIMITS = {
  body: 1024,
  buttons: 3,
  rows: 10,
  buttonTitle: 20,
  rowTitle: 24,
  rowDescription: 72,
  id: 256,
} as const;

const cut = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return [...t].length > max
    ? `${[...t]
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : t;
};

/**
 * The provider's `interactive` object, or null when this message cannot be shown that way. Callers then send the
 * text version, which says the same with numbers. Ids are opaque to WhatsApp and carry no authority by themselves.
 */
export function toInteractive(p: AssistantInteractivePayload): Record<string, unknown> | null {
  const body = p.bodyText.trim();
  const ids = new Set(p.options.map((o) => o.id));
  if (!body || [...body].length > INTERACTIVE_LIMITS.body || !p.options.length) return null;
  if (ids.size !== p.options.length || p.options.some((o) => !o.id || !o.title.trim())) return null;
  if (p.options.some((o) => o.id.length > INTERACTIVE_LIMITS.id)) return null;
  if (p.kind === 'BUTTONS') {
    if (p.options.length > INTERACTIVE_LIMITS.buttons) return null;
    return {
      type: 'button',
      body: { text: body },
      action: {
        buttons: p.options.map((o) => ({
          type: 'reply',
          reply: { id: o.id, title: cut(o.title, INTERACTIVE_LIMITS.buttonTitle) },
        })),
      },
    };
  }
  if (p.options.length > INTERACTIVE_LIMITS.rows) return null;
  return {
    type: 'list',
    body: { text: body },
    action: {
      button: cut(p.listButton || 'Choose', INTERACTIVE_LIMITS.buttonTitle),
      sections: [
        {
          title: cut(p.listButton || 'Choose', INTERACTIVE_LIMITS.rowTitle),
          rows: p.options.map((o) => ({
            id: o.id,
            title: cut(o.title, INTERACTIVE_LIMITS.rowTitle),
            ...(o.description
              ? { description: cut(o.description, INTERACTIVE_LIMITS.rowDescription) }
              : {}),
          })),
        },
      ],
    },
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
