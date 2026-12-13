/**
 * Deterministic reading of a message: no AI, no I/O. Only the command word is normalized; the rest of the message
 * keeps its language, punctuation and line breaks.
 */
export type AssistantRoute =
  | {
      type: 'STOP' | 'START' | 'HELP' | 'WORKSPACE' | 'RESUME' | 'MY_TASKS' | 'ACK' | 'EMPTY';
    }
  | { type: 'CONFIRM' | 'CANCEL' | 'STATUS'; code: string | null }
  | { type: 'NUMBER'; value: number; code: string | null }
  | { type: 'EDIT'; code: string | null; text: string }
  | { type: 'CONTENT'; intentHint: 'TASK' | 'IDEA' | null; text: string };

type PlainCommand = 'STOP' | 'START' | 'HELP' | 'WORKSPACE' | 'RESUME' | 'MY_TASKS' | 'ACK';

const PLAIN: Record<PlainCommand, string[]> = {
  STOP: ['stop', 'unsubscribe', 'optout', 'opt-out'],
  START: ['start', 'optin', 'opt-in'],
  HELP: ['hi', 'hii', 'hello', 'hey', 'help', 'menu', 'namaste', 'नमस्ते', 'मदद'],
  WORKSPACE: ['workspace', 'workspaces', 'switch workspace', 'change workspace'],
  RESUME: ['resume'],
  MY_TASKS: ['my tasks', 'my task', 'mere task', 'mere tasks', 'मेरे टास्क'],
  // Polite noises. They are answered only when a draft is waiting, and they never confirm one.
  ACK: [
    'ok',
    'okay',
    'k',
    'thanks',
    'thank you',
    'thx',
    'great',
    'nice',
    'good',
    'shukriya',
    'dhanyavaad',
    'धन्यवाद',
    '👍',
    '🙏',
  ],
};
export const STOP_WORDS: readonly string[] = PLAIN.STOP;

const COMMANDS = new Map(
  (Object.entries(PLAIN) as Array<[PlainCommand, string[]]>).flatMap(([type, words]) =>
    words.map((w) => [w, type] as const),
  ),
);
/** Words that answer a draft, alone or followed by its code. */
const ANSWERS = new Map<string, 'CONFIRM' | 'CANCEL' | 'STATUS'>([
  ['yes', 'CONFIRM'],
  ['confirm', 'CONFIRM'],
  ['haan', 'CONFIRM'],
  ['हाँ', 'CONFIRM'],
  ['हां', 'CONFIRM'],
  ['cancel', 'CANCEL'],
  ['no', 'CANCEL'],
  ['रद्द', 'CANCEL'],
  ['status', 'STATUS'],
]);

/** Letter, digit, letter, digit: short to type and never an ordinary word or a time such as "10am". */
export const DRAFT_CODE = '[a-z][0-9][a-z][0-9]';
const ANSWER_RE = new RegExp(`^(\\S+)(?: (${DRAFT_CODE}))?$`);
const NUMBER_RE = new RegExp(`^(\\d{1,2})(?: (${DRAFT_CODE}))?$`);
const EDIT_RE = new RegExp(
  `^(?:edit|change|badlo)(?:\\s+(${DRAFT_CODE}))?(?:\\s*[:\\-–]\\s*|\\s+|$)`,
  'i',
);
const INTENT_RE = /^(?:(?:new|add|create)\s+)?(task|todo|idea|टास्क|आइडिया)(?:\s*[:\-–]\s*|\s+|$)/i;
/** "Ek idea hai, ..." and "I have an idea ..." say what they are without the prefix. */
const IDEA_PHRASE_RE =
  /^(?:(?:mera|mere paas|i have|i've got|here'?s)\s+)?(?:ek|an|a new|one)\s+(?:naya\s+)?idea\b/i;

export function routeMessage(raw: string | null | undefined): AssistantRoute {
  const text = String(raw || '').trim();
  if (!text) return { type: 'EMPTY' };
  const plain = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[.!?।,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // "ok 👍" is "ok"; a lone "👍" stays what it is
  const word =
    plain.replace(/\s*[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F]+$/u, '') || plain;
  const command = COMMANDS.get(word);
  if (command) return { type: command };
  const number = word.match(NUMBER_RE);
  if (number) return { type: 'NUMBER', value: Number(number[1]), code: upper(number[2]) };
  const answer = word.match(ANSWER_RE);
  const meaning = answer && ANSWERS.get(answer[1]);
  if (meaning) return { type: meaning, code: upper(answer[2]) };
  const edit = text.match(EDIT_RE);
  if (edit) return { type: 'EDIT', code: upper(edit[1]), text: text.slice(edit[0].length).trim() };
  const intent = text.match(INTENT_RE);
  if (intent) {
    const hint = /^(idea|आइडिया)$/i.test(intent[1]) ? 'IDEA' : 'TASK';
    return { type: 'CONTENT', intentHint: hint, text: text.slice(intent[0].length).trim() };
  }
  return { type: 'CONTENT', intentHint: IDEA_PHRASE_RE.test(text) ? 'IDEA' : null, text };
}

const upper = (code: string | undefined): string | null => (code ? code.toUpperCase() : null);

/** Workspace names are typed by people; keep them on one line and free of WhatsApp formatting. */
export const plainName = (name: string): string =>
  name
    .replace(/[*_~`\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'Workspace';

export const REPLIES = {
  help: (workspace: string | null) =>
    [
      `Intellix.Bot assistant${workspace ? ` · ${plainName(workspace)}` : ''}`,
      'Send a text or a voice note, for example:',
      '• task Call the client tomorrow at 4 pm',
      '• idea Weekly demo day',
      '• my tasks',
      '• workspace (choose another workspace)',
      'Send STOP to stop WhatsApp messages.',
    ].join('\n'),
  chooseWorkspace: (names: string[]) =>
    [
      'Which workspace is this for?',
      ...names.map((n, i) => `${i + 1}. ${plainName(n)}`),
      'Reply with the number within 10 minutes.',
    ].join('\n'),
  workspaceChosen: (name: string) => `You are now using ${plainName(name)}.`,
  workspacePinned: (name: string) =>
    `This number belongs to ${plainName(name)}, so messages here always go to that workspace.`,
  onlyWorkspace: (name: string) =>
    `You are using ${plainName(name)}. It is your only workspace with the WhatsApp assistant.`,
  noWorkspace:
    'The WhatsApp assistant is not available for your account yet. Ask your workspace admin to turn it on.',
  badNumber: (max: number) => `Please reply with a number from 1 to ${max}.`,
  nothingToChoose:
    'There is nothing to choose right now, or the choice has expired. Send your message again.',
  nothingWaiting: 'Nothing is waiting for you here. Send a task or an idea to begin.',
  cancelled: 'Cancelled. Nothing was created.',
  workspaceLost: 'That workspace is no longer available to you here. Send your message again.',
  started: 'WhatsApp messages are on again. Send "help" to see what you can do.',
  unsupported: 'I can read text and voice notes only. Please send one of those.',
  draftingOff:
    'I read your message, but creating tasks and ideas from WhatsApp is not available yet. Nothing was created.',
  myTasksOff: 'Your task list is not available here right now. Please open the app.',
  describe: (hint: 'TASK' | 'IDEA') =>
    hint === 'TASK'
      ? 'What is the task? Send it as: task Call the client tomorrow at 4 pm'
      : 'What is the idea? Send it as: idea Weekly demo day',
  dailyLimit: (voice: boolean, limit: number) =>
    `You have reached today's limit of ${limit} ${voice ? 'voice notes' : 'requests'}. You can continue tomorrow, or use the app now.`,
  workspaceLimit:
    "Your workspace has reached today's limit for the WhatsApp assistant. Please use the app, or try again tomorrow.",
  voiceOff: 'Voice notes are not available here yet. Please type your message.',
  voiceExpired: 'I could not open that voice note any more. Please record it again.',
  voiceTooLong: (seconds: number) =>
    `That voice note is too long. Please keep it under ${seconds} seconds.`,
  voiceUnreadable: 'I could not read that audio. Please record a voice note or type your message.',
  voiceEmpty:
    'I could not hear any words in that voice note. Please try again or type your message.',
  voiceUnavailable:
    'Voice notes cannot be read for your workspace right now. Please type your message.',
  failed: 'Something went wrong and your message was not handled. Please send it again.',
} as const;
