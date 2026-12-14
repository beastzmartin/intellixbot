import { getZonedParts, normalizeTimeZone } from '../../../common/utils/timezone-date.util';

/** A change to a draft that needs no AI. `due: null` removes the deadline. */
export interface SimpleEdit {
  title?: string;
  priority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  due?: { date?: string; time?: string } | null;
  /** A name to look up among the members, or ME. */
  assignee?: string;
}

const PRIORITY: Record<string, SimpleEdit['priority']> = {
  urgent: 'URGENT',
  high: 'HIGH',
  medium: 'MEDIUM',
  normal: 'MEDIUM',
  low: 'LOW',
};
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const LEVEL = '(urgent|high|medium|normal|low)';
const TAIL = '(?:\\s+(?:kar\\s*do|kardo|krdo|karo|kar|rakho|rakh\\s*do|please|pls))?';
const PRIORITY_RES = [
  new RegExp(`^(?:the\\s+)?priority\\s*(?:to|:|-|is|=)?\\s*${LEVEL}${TAIL}$`),
  new RegExp(
    `^(?:(?:make|set|mark|keep)\\s+)?(?:it\\s+|this\\s+|isko\\s+|ise\\s+)?(?:a\\s+|as\\s+)?${LEVEL}(?:\\s*-?\\s*priority)${TAIL}$`,
  ),
];
const DUE_WORD =
  '(?:(?:and|with)\\s+)?(?:(?:make|set|change|move|keep)\\s+)?(?:it\\s+|the\\s+|iski\\s+|iska\\s+)?(?:(?:due(?:\\s+date)?|deadline|date|time)\\s*(?:(?:to|by|on|is)\\b|:|-)?\\s*|(?:due\\s+)?(?:by|on|for|to|at)\\s+)';

/** "5 pm", "5:30pm", "17:00", "5 baje" is left to the AI because it does not say morning or evening. */
function clock(s: string): string | null {
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m || (!m[2] && !m[3])) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3] ? h < 1 || h > 12 : h > 23) return null;
  if (min > 59) return null;
  if (m[3]) h = (h % 12) + (m[3] === 'pm' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function day(word: string, timezone: string, now: Date): string | null {
  const p = getZonedParts(now, normalizeTimeZone(timezone));
  const today = new Date(Date.UTC(p.year, p.month - 1, p.day));
  let add: number;
  if (word === 'today' || word === 'aaj') add = 0;
  else if (word === 'tomorrow') add = 1;
  else {
    const i = DAYS.indexOf(word);
    if (i < 0) return null;
    add = (i - today.getUTCDay() + 7) % 7;
    // "Friday" said on a Friday can mean either; the AI gets to read the whole sentence
    if (!add) return null;
  }
  today.setUTCDate(today.getUTCDate() + add);
  return today.toISOString().slice(0, 10);
}

function due(part: string, timezone: string, now: Date): SimpleEdit['due'] | undefined {
  if (/^(?:no|remove(?:\s+the)?|without(?:\s+a)?)\s+(?:deadline|due\s+date)$/.test(part))
    return null;
  const m = part.match(new RegExp(`^${DUE_WORD}(.+)$`));
  const rest = (m ? m[1] : part).replace(/\s+(?:tak|ko)$/, '').trim();
  const [, first, time] = rest.match(/^([a-z]+)(?:[\s,]+(?:at\s+|by\s+)?(.+))?$/) ?? [];
  if (first) {
    const date = day(first, timezone, now);
    // A bare weekday is only a deadline when the person said so ("deadline Friday", "by Friday")
    if (!date || (!m && !time)) return undefined;
    if (!time) return { date };
    const t = clock(time);
    return t ? { date, time: t } : undefined;
  }
  const t = m ? clock(rest) : null;
  return t ? { time: t } : undefined;
}

/**
 * Reads a correction such as "make it high priority and deadline Friday 5 pm". Returns null unless every part of it
 * was understood: half of a sentence must never be applied as if it were the whole.
 */
export function parseSimpleEdit(
  raw: string,
  timezone: string,
  now = new Date(),
): SimpleEdit | null {
  const text = raw.trim().replace(/[.!।]+$/, '');
  const title = text.match(
    /^(?:change\s+|set\s+)?(?:the\s+)?title(?:\s+to|\s+is)?\s*[:\-]?\s+(.+)$/is,
  )?.[1];
  if (title) return { title: title.trim() };
  const parts = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .split(/\s*(?:,|;|\band\b|\baur\b|&)\s*/)
    .filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const out: SimpleEdit = {};
  for (const part of parts) {
    const level = PRIORITY_RES.map((r) => part.match(r)?.[1]).find(Boolean);
    const who = part.match(
      /^(?:(?:re)?assign(?:\s+(?:it|this))?|give\s+(?:it|this))\s+to\s+([\p{L}\p{M}.' -]{2,60})$/u,
    )?.[1];
    if (level && !out.priority) out.priority = PRIORITY[level];
    else if (who && !out.assignee)
      out.assignee = /^(me|myself|self)$/.test(who.trim()) ? 'ME' : who.trim();
    else {
      const d = due(part, timezone, now);
      if (d === undefined || out.due !== undefined) return null;
      out.due = d;
    }
  }
  return out;
}
