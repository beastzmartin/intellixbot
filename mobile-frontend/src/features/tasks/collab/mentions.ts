/**
 * Comment mentions (repo unit 10).
 *
 * The server recognises a mention as `@<user UUID>` in the comment text
 * (tasks.service.ts createTaskComment: /@([a-f0-9-]{36})/gi) and records it
 * only for real users. The composer shows `@Display Name` while typing and
 * swaps each chosen name for its id token just before sending; incoming text
 * is rendered back with names from the comment's own `mentions` rows (or the
 * member picker), never by guessing.
 */

export const MENTION_TOKEN_RE = /@([a-f0-9-]{36})/gi;

export interface MentionCandidate {
  userId: string;
  displayName: string;
}

export interface ChosenMention {
  userId: string;
  displayName: string;
}

/** The `@query` the cursor is in, or null. A query stops at whitespace or another `@`. */
export function activeMentionQuery(text: string, cursor: number): {start: number; query: string} | null {
  const upto = text.slice(0, Math.max(0, Math.min(cursor, text.length)));
  const at = upto.lastIndexOf('@');
  if (at < 0) {
    return null;
  }
  if (at > 0 && !/\s/.test(upto[at - 1] ?? '')) {
    return null; // part of an email address or a word
  }
  const query = upto.slice(at + 1);
  if (/[\s@]/.test(query) || query.length > 40) {
    return null;
  }
  return {start: at, query};
}

export function filterCandidates(candidates: ReadonlyArray<MentionCandidate>, query: string, limit = 8): MentionCandidate[] {
  const q = query.trim().toLowerCase();
  return candidates.filter(c => q === '' || c.displayName.toLowerCase().includes(q)).slice(0, limit);
}

/** Replaces the active `@query` with `@Display Name ` and records the choice. */
export function insertMention(
  text: string,
  cursor: number,
  candidate: MentionCandidate,
): {text: string; cursor: number} {
  const active = activeMentionQuery(text, cursor);
  if (active == null) {
    return {text, cursor};
  }
  const insert = `@${candidate.displayName} `;
  const next = text.slice(0, active.start) + insert + text.slice(cursor);
  return {text: next, cursor: active.start + insert.length};
}

/**
 * Converts the composer text to what the server parses: each chosen
 * `@Display Name` becomes `@<userId>`. Longer names are replaced first so
 * "Ana Maria" is not consumed by "Ana". Names the person deleted are not sent.
 */
export function encodeMentions(text: string, chosen: ReadonlyArray<ChosenMention>): {content: string; mentionedUserIds: string[]} {
  const unique = new Map<string, ChosenMention>();
  for (const c of chosen) {
    unique.set(`${c.userId}|${c.displayName}`, c);
  }
  const sorted = [...unique.values()].sort((a, b) => b.displayName.length - a.displayName.length);
  let content = text;
  const ids = new Set<string>();
  for (const c of sorted) {
    const needle = `@${c.displayName}`;
    if (c.displayName === '' || !content.includes(needle)) {
      continue;
    }
    content = content.split(needle).join(`@${c.userId}`);
    ids.add(c.userId);
  }
  return {content, mentionedUserIds: [...ids]};
}

export interface TextSegment {
  kind: 'text' | 'mention';
  text: string;
  userId?: string;
}

/** Splits stored comment text for display; unknown ids read as "someone" rather than a raw id. */
export function renderMentions(content: string, names: ReadonlyMap<string, string>): TextSegment[] {
  const out: TextSegment[] = [];
  let last = 0;
  for (const m of content.matchAll(MENTION_TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) {
      out.push({kind: 'text', text: content.slice(last, idx)});
    }
    const userId = (m[1] ?? '').toLowerCase();
    out.push({kind: 'mention', text: `@${names.get(userId) ?? 'someone'}`, userId});
    last = idx + m[0].length;
  }
  if (last < content.length) {
    out.push({kind: 'text', text: content.slice(last)});
  }
  return out;
}
