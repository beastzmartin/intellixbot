import { tr } from './whatsapp-assistant-language';

export type TaskFilter = 'OPEN' | 'TODAY' | 'OVERDUE' | 'DONE';
export type TaskVerb = 'DETAILS' | 'COMPLETE' | 'START';

/**
 * Deterministic reading of a message: no AI, no I/O. Only the command word is normalized; the rest of the message
 * keeps its language, punctuation and line breaks.
 */
export type AssistantRoute =
  | {
      type:
        | 'STOP'
        | 'START'
        | 'GREETING'
        | 'MENU'
        | 'HELP'
        | 'WORKSPACE'
        | 'RESUME'
        | 'BACK'
        | 'RESET'
        | 'MY_IDEAS'
        | 'ACK'
        | 'EMPTY';
    }
  | { type: 'LIST'; filter: TaskFilter }
  | { type: 'NEW'; what: 'TASK' | 'IDEA' }
  /** Something about one existing task: "complete the first one", "details TSK-12". */
  | { type: 'TASK_REF'; verb: TaskVerb; ref: string }
  | { type: 'CONFIRM' | 'CANCEL' | 'STATUS'; code: string | null }
  /** Buttons only: an idea draft becomes a task draft; a row or an action of a task list. */
  | { type: 'TO_TASK'; code: string }
  | { type: 'PICK'; list: string; pick: string; verb: TaskVerb }
  | { type: 'NUMBER'; value: number; code: string | null }
  | { type: 'EDIT'; code: string | null; text: string }
  | { type: 'CONTENT'; intentHint: 'TASK' | 'IDEA' | null; text: string };

type PlainCommand = Exclude<
  Extract<AssistantRoute, { type: unknown }>['type'],
  | 'TO_TASK'
  | 'PICK'
  | 'EMPTY'
  | 'LIST'
  | 'NEW'
  | 'TASK_REF'
  | 'CONFIRM'
  | 'CANCEL'
  | 'STATUS'
  | 'NUMBER'
  | 'EDIT'
  | 'CONTENT'
>;

const PLAIN: Record<PlainCommand, string[]> = {
  STOP: ['stop', 'unsubscribe', 'optout', 'opt-out'],
  START: ['start', 'optin', 'opt-in'],
  GREETING: [
    'hi',
    'hii',
    'hiii',
    'hello',
    'hey',
    'good morning',
    'good afternoon',
    'good evening',
    'namaste',
    'namaskar',
    'नमस्ते',
    'नमस्कार',
  ],
  MENU: ['menu', 'home', 'main menu', 'मेनू', 'मेन्यू'],
  HELP: ['help', 'commands', 'madad', 'मदद'],
  WORKSPACE: [
    'workspace',
    'workspaces',
    'switch workspace',
    'change workspace',
    'workspace badlo',
    'workspace change karo',
  ],
  RESUME: [
    'resume',
    'continue',
    'continue previous task',
    'continue draft',
    'continue previous',
    'wapas dikhao',
  ],
  BACK: ['back', 'go back', 'wapas', 'peeche', 'वापस'],
  RESET: ['reset', 'start over', 'restart'],
  MY_IDEAS: ['my ideas', 'my idea', 'mere idea', 'mere ideas', 'मेरे आइडिया'],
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

const LISTS: Record<TaskFilter, string[]> = {
  OPEN: [
    'my tasks',
    'my task',
    'tasks',
    'pending tasks',
    'my pending tasks',
    'show my tasks',
    'mere task',
    'mere tasks',
    'mere task dikhao',
    'मेरे टास्क',
    'मेरे काम',
  ],
  TODAY: [
    'today',
    "today's tasks",
    'todays tasks',
    'tasks today',
    "today's priorities",
    'todays priorities',
    'what are my tasks today',
    'my tasks today',
    'aaj ke task',
    'aaj ke tasks',
    'aaj ka kaam',
    'aaj kya karna hai',
    'आज के काम',
    'आज के टास्क',
  ],
  OVERDUE: [
    'overdue',
    'overdue tasks',
    'my overdue tasks',
    'late tasks',
    'pending overdue',
    'बाकी काम',
  ],
  DONE: [
    'completed tasks',
    'my completed tasks',
    'done tasks',
    'recently completed',
    'recently completed tasks',
  ],
};
const NEW: Record<'TASK' | 'IDEA', string[]> = {
  TASK: ['create task', 'new task', 'add task', 'task banao', 'naya task', 'नया टास्क'],
  IDEA: ['capture idea', 'new idea', 'add idea', 'create idea', 'naya idea', 'नया आइडिया'],
};
const PHRASES = new Map<string, AssistantRoute>([
  ...Object.entries(LISTS).flatMap(([filter, words]) =>
    words.map((w) => [w, { type: 'LIST', filter: filter as TaskFilter }] as const),
  ),
  ...Object.entries(NEW).flatMap(([what, words]) =>
    words.map((w) => [w, { type: 'NEW', what: what as 'TASK' | 'IDEA' }] as const),
  ),
]);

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

export const TASK_KEY = '[a-z][a-z0-9]{1,9}-\\d{1,7}';
const ORDINALS: Array<[RegExp, number]> = [
  [/^(?:first|1st|pehla|pehle|pahla|पहला|पहले)$/, 1],
  [/^(?:second|2nd|dusra|doosra|dusre|दूसरा)$/, 2],
  [/^(?:third|3rd|teesra|tisra|तीसरा)$/, 3],
  [/^(?:fourth|4th|chautha|चौथा)$/, 4],
  [/^(?:fifth|5th|paanchva|पाँचवाँ)$/, 5],
  [/^(?:last|aakhri|आखिरी)$/, -1],
];
/** "the first one", "task 2", "#3" as a position in the list shown last; -1 is the last one. Null for a name. */
export function taskPosition(ref: string): number | null {
  const w = ref
    .toLowerCase()
    .replace(/^(?:the|task|number|no\.?|#)\s*/g, '')
    .replace(/\s+(?:one|task|wala|wale|टास्क)$/g, '')
    .replace(/^(?:task|#)\s*/, '')
    .trim();
  if (/^\d{1,2}$/.test(w)) return Number(w) || null;
  return ORDINALS.find(([re]) => re.test(w))?.[1] ?? null;
}
const isPointer = (ref: string): boolean =>
  taskPosition(ref) !== null || new RegExp(`^(?:task\\s+)?${TASK_KEY}$`, 'i').test(ref.trim());

const DONE_WORDS = '(?:done|complete|completed|finished|finish|khatam|poora|pura)';
const DO_WORDS = '(?:\\s+(?:kar\\s*do|kardo|krdo|karo|kar\\s*de|ho\\s*gaya|hogaya|please))?';
/**
 * Only wordings that cannot be new work. "Complete the homepage by Friday" may be a task to create, so a name after
 * "complete" goes to the classifier; a position, a task key or "mark ... as done" does not need it.
 */
function taskReference(word: string): AssistantRoute | null {
  const of = (verb: TaskVerb, ref: string | undefined, pointerOnly: boolean) =>
    ref && (!pointerOnly || isPointer(ref)) ? { type: 'TASK_REF' as const, verb, ref } : null;
  return (
    of(
      'COMPLETE',
      word.match(new RegExp(`^mark\\s+(.+?)\\s+(?:as\\s+)?${DONE_WORDS}$`))?.[1],
      false,
    ) ??
    of('COMPLETE', word.match(/^(?:complete|finish|close|done)\s+(.+)$/)?.[1], true) ??
    of(
      'COMPLETE',
      word.match(new RegExp(`^(.+?)\\s+(?:is\\s+)?${DONE_WORDS}${DO_WORDS}$`))?.[1],
      true,
    ) ??
    of('START', word.match(/^(?:start|begin)\s+(.+)$/)?.[1], true) ??
    of(
      'START',
      word.match(/^(.+?)\s+(?:start|shuru)(?:\s+(?:kar\s*do|kardo|krdo|karo))?$/)?.[1],
      true,
    ) ??
    of(
      'DETAILS',
      word.match(/^(?:show\s+)?(?:me\s+)?(?:the\s+)?details?\s+(?:of|for)\s+(.+)$/)?.[1],
      false,
    ) ??
    of('DETAILS', word.match(/^(?:show|open|details?|view)\s+(.+)$/)?.[1], true) ??
    of('DETAILS', word.match(new RegExp(`^(${TASK_KEY})$`))?.[1], true)
  );
}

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
  const phrase = PHRASES.get(word);
  if (phrase) return phrase;
  const number = word.match(NUMBER_RE);
  if (number) return { type: 'NUMBER', value: Number(number[1]), code: upper(number[2]) };
  const answer = word.match(ANSWER_RE);
  const meaning = answer && ANSWERS.get(answer[1]);
  if (meaning) return { type: meaning, code: upper(answer[2]) };
  const about = taskReference(word);
  if (about) return about;
  const edit = text.match(EDIT_RE);
  if (edit) return { type: 'EDIT', code: upper(edit[1]), text: text.slice(edit[0].length).trim() };
  const intent = text.match(INTENT_RE);
  if (intent) {
    const hint = /^(idea|आइडिया)$/i.test(intent[1]) ? 'IDEA' : 'TASK';
    return { type: 'CONTENT', intentHint: hint, text: text.slice(intent[0].length).trim() };
  }
  return { type: 'CONTENT', intentHint: IDEA_PHRASE_RE.test(text) ? 'IDEA' : null, text };
}

const MENU_TAPS: Record<string, AssistantRoute> = {
  'new-task': { type: 'NEW', what: 'TASK' },
  'new-idea': { type: 'NEW', what: 'IDEA' },
  tasks: { type: 'LIST', filter: 'OPEN' },
  today: { type: 'LIST', filter: 'TODAY' },
  overdue: { type: 'LIST', filter: 'OVERDUE' },
  ideas: { type: 'MY_IDEAS' },
  workspace: { type: 'WORKSPACE' },
  help: { type: 'HELP' },
  resume: { type: 'RESUME' },
  // Also ends a question that was waiting for an answer
  menu: { type: 'BACK' },
};
/** Ready-made corrections of a task draft: what the person would otherwise type. None of them needs AI. */
const QUICK_EDITS: Record<string, string> = {
  today: 'deadline today',
  tomorrow: 'deadline tomorrow',
  nodue: 'no deadline',
  urgent: 'urgent priority',
  high: 'high priority',
  medium: 'medium priority',
  low: 'low priority',
  me: 'assign to me',
};
/**
 * What a tapped button or list row stands for. Only its id counts, never its title. Null: not one of ours. An id is
 * a pointer, not a permission: the draft, list and person behind it are looked up and checked when it is used.
 */
export function routeTap(id: string): AssistantRoute | null {
  const menu = id.match(/^m:([a-z-]{1,20})$/);
  if (menu) return MENU_TAPS[menu[1]] ?? null;
  const draft = id.match(/^d:([A-Z]\d[A-Z]\d):(ok|no|edit|task|[1-9])$/);
  if (draft) {
    const [, code, what] = draft;
    if (what === 'ok') return { type: 'CONFIRM', code };
    if (what === 'no') return { type: 'CANCEL', code };
    if (what === 'edit') return { type: 'EDIT', code, text: '' };
    if (what === 'task') return { type: 'TO_TASK', code };
    return { type: 'NUMBER', value: Number(what), code };
  }
  const quick = id.match(/^d:([A-Z]\d[A-Z]\d):(show|e-([a-z]{2,10}))$/);
  if (quick) {
    const [, code, what, change] = quick;
    if (what === 'show') return { type: 'STATUS', code };
    return Object.hasOwn(QUICK_EDITS, change)
      ? { type: 'EDIT', code, text: QUICK_EDITS[change] }
      : null;
  }
  const row = id.match(/^t:([\w-]{6,40}):([1-9]|more)$/);
  if (row) return { type: 'PICK', list: row[1], pick: row[2], verb: 'DETAILS' };
  const act = id.match(/^x:(start|complete):([\w-]{6,40}):([1-9])$/);
  return act
    ? { type: 'PICK', list: act[2], pick: act[3], verb: act[1] === 'start' ? 'START' : 'COMPLETE' }
    : null;
}

const upper = (code: string | undefined): string | null => (code ? code.toUpperCase() : null);

/** Workspace names are typed by people; keep them on one line and free of WhatsApp formatting. */
export const plainName = (name: string): string =>
  name
    .replace(/[*_~`\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'Workspace';

/** Every sentence exists in three languages; `tr` picks the one of the current conversation. */
export const REPLIES = {
  help: (workspace: string | null) =>
    [
      `*Intellix.Bot assistant*${workspace ? ` · ${plainName(workspace)}` : ''}`,
      tr(
        'Type or say what you need, in your own words:',
        'जो चाहिए, अपने शब्दों में लिखें या बोलें:',
        'Jo chahiye, apne shabdon mein likhein ya bolein:',
      ),
      '• task Call the client tomorrow at 4 pm',
      '• idea Weekly demo day',
      '• my tasks, today, overdue',
      '• complete 1, start TSK-12',
      '• workspace, menu, resume, cancel, reset',
      tr(
        'Send STOP to stop WhatsApp messages.',
        'WhatsApp संदेश बंद करने के लिए STOP भेजें।',
        'WhatsApp messages band karne ke liye STOP bhejein.',
      ),
    ].join('\n'),
  chooseWorkspace: (names: string[]) =>
    [
      tr(
        'Which workspace is this for?',
        'यह किस वर्कस्पेस के लिए है?',
        'Yeh kis workspace ke liye hai?',
      ),
      ...names.map((n, i) => `${i + 1}. ${plainName(n)}`),
      tr(
        'Reply with the number within 10 minutes.',
        '10 मिनट के अंदर नंबर भेजें।',
        '10 minute ke andar number bhejein.',
      ),
    ].join('\n'),
  workspaceChosen: (name: string) =>
    tr(
      `You are now using ${plainName(name)}.`,
      `अब आप ${plainName(name)} इस्तेमाल कर रहे हैं।`,
      `Ab aap ${plainName(name)} use kar rahe hain.`,
    ),
  workspacePinned: (name: string) =>
    tr(
      `This number belongs to ${plainName(name)}, so messages here always go to that workspace.`,
      `यह नंबर ${plainName(name)} का है, इसलिए यहाँ के संदेश हमेशा उसी वर्कस्पेस में जाते हैं।`,
      `Yeh number ${plainName(name)} ka hai, isliye yahan ke messages hamesha usi workspace mein jaate hain.`,
    ),
  onlyWorkspace: (name: string) =>
    tr(
      `You are using ${plainName(name)}. It is your only workspace with the WhatsApp assistant.`,
      `आप ${plainName(name)} इस्तेमाल कर रहे हैं। WhatsApp असिस्टेंट वाला यही एक वर्कस्पेस है।`,
      `Aap ${plainName(name)} use kar rahe hain. WhatsApp assistant wala yahi ek workspace hai.`,
    ),
  get noWorkspace() {
    return tr(
      'The WhatsApp assistant is not available for your account yet. Ask your workspace admin to turn it on.',
      'WhatsApp असिस्टेंट अभी आपके अकाउंट के लिए उपलब्ध नहीं है। अपने वर्कस्पेस एडमिन से इसे चालू करने को कहें।',
      'WhatsApp assistant abhi aapke account ke liye available nahi hai. Apne workspace admin se ise on karne ko kahein.',
    );
  },
  /** The same words whatever the reason is, so nobody learns whether an account exists. */
  unlinked: (link: string) =>
    [
      'I cannot link this WhatsApp number to an active Intellix.Bot account.',
      'Sign in to Intellix.Bot, verify this mobile number in your account settings, then write here again.',
      link,
    ].join('\n'),
  badNumber: (max: number) =>
    tr(
      `Please reply with a number from 1 to ${max}.`,
      `कृपया 1 से ${max} तक का नंबर भेजें।`,
      `Please 1 se ${max} tak ka number bhejein.`,
    ),
  get nothingToChoose() {
    return tr(
      'There is nothing to choose right now, or the choice has expired. Send your message again.',
      'अभी चुनने के लिए कुछ नहीं है, या समय निकल गया। अपना संदेश फिर भेजें।',
      'Abhi chunne ke liye kuch nahi hai, ya time nikal gaya. Apna message phir bhejein.',
    );
  },
  get optionExpired() {
    return tr(
      'That option has expired. Nothing was changed. Send "menu" to start again.',
      'वह विकल्प पुराना हो गया है। कुछ नहीं बदला। फिर शुरू करने के लिए "menu" भेजें।',
      'Woh option purana ho gaya hai. Kuch nahi badla. Phir shuru karne ke liye "menu" bhejein.',
    );
  },
  get nothingWaiting() {
    return tr(
      'Nothing is waiting for you here. Send a task or an idea to begin.',
      'यहाँ कुछ बाकी नहीं है। शुरू करने के लिए टास्क या आइडिया भेजें।',
      'Yahan kuch pending nahi hai. Shuru karne ke liye task ya idea bhejein.',
    );
  },
  get cancelled() {
    return tr(
      'Cancelled. Nothing was created.',
      'रद्द कर दिया। कुछ नहीं बनाया गया।',
      'Cancel kar diya. Kuch nahi banaya gaya.',
    );
  },
  get cancelledChange() {
    return tr(
      'Cancelled. The task was not changed.',
      'रद्द कर दिया। टास्क में कुछ नहीं बदला।',
      'Cancel kar diya. Task mein kuch nahi badla.',
    );
  },
  get reset() {
    return tr(
      'Done. Open drafts were cancelled and nothing was created.',
      'हो गया। खुले ड्राफ्ट रद्द कर दिए, कुछ नहीं बनाया गया।',
      'Ho gaya. Khule drafts cancel kar diye, kuch nahi banaya gaya.',
    );
  },
  get workspaceLost() {
    return tr(
      'That workspace is no longer available to you here. Send your message again.',
      'वह वर्कस्पेस अब यहाँ आपके लिए उपलब्ध नहीं है। अपना संदेश फिर भेजें।',
      'Woh workspace ab yahan aapke liye available nahi hai. Apna message phir bhejein.',
    );
  },
  get started() {
    return tr(
      'WhatsApp messages are on again. Send "help" to see what you can do.',
      'WhatsApp संदेश फिर चालू हैं। क्या-क्या कर सकते हैं, देखने के लिए "help" भेजें।',
      'WhatsApp messages phir on hain. Kya-kya kar sakte hain, dekhne ke liye "help" bhejein.',
    );
  },
  get unsupported() {
    return tr(
      'I can read text and voice notes only. Please send one of those.',
      'मैं सिर्फ टेक्स्ट और वॉइस नोट समझ सकता हूँ। कृपया उनमें से एक भेजें।',
      'Main sirf text aur voice note samajh sakta hoon. Please unme se ek bhejein.',
    );
  },
  get draftingOff() {
    return tr(
      'I read your message, but creating tasks and ideas from WhatsApp is not available yet. Nothing was created.',
      'संदेश मिल गया, लेकिन WhatsApp से टास्क और आइडिया बनाना अभी उपलब्ध नहीं है। कुछ नहीं बनाया गया।',
      'Message mil gaya, lekin WhatsApp se task aur idea banana abhi available nahi hai. Kuch nahi banaya gaya.',
    );
  },
  get myTasksOff() {
    return tr(
      'Your task list is not available here right now. Please open the app.',
      'आपकी टास्क सूची अभी यहाँ उपलब्ध नहीं है। कृपया ऐप खोलें।',
      'Aapki task list abhi yahan available nahi hai. Please app kholein.',
    );
  },
  describe: (hint: 'TASK' | 'IDEA') =>
    hint === 'TASK'
      ? tr(
          'What is the task? Type it or send a voice note, for example: Call the client tomorrow at 4 pm',
          'टास्क क्या है? लिखें या वॉइस नोट भेजें, जैसे: कल शाम 4 बजे क्लाइंट को कॉल करना है',
          'Task kya hai? Likhein ya voice note bhejein, jaise: Kal 4 pm client ko call karna hai',
        )
      : tr(
          'What is the idea? Type it or send a voice note.',
          'आइडिया क्या है? लिखें या वॉइस नोट भेजें।',
          'Idea kya hai? Likhein ya voice note bhejein.',
        ),
  dailyLimit: (voice: boolean) =>
    tr(
      `You have reached today's limit for ${voice ? 'voice notes' : 'requests'}. You can continue tomorrow, or use the app now.`,
      `आज की ${voice ? 'वॉइस नोट' : 'रिक्वेस्ट'} की सीमा पूरी हो गई। कल फिर कोशिश करें, या अभी ऐप इस्तेमाल करें।`,
      `Aaj ki ${voice ? 'voice note' : 'request'} limit poori ho gayi. Kal phir try karein, ya abhi app use karein.`,
    ),
  get workspaceLimit() {
    return tr(
      "Your workspace has reached today's limit for the WhatsApp assistant. Please use the app, or try again tomorrow.",
      'आपके वर्कस्पेस की आज की WhatsApp असिस्टेंट सीमा पूरी हो गई। कृपया ऐप इस्तेमाल करें या कल फिर कोशिश करें।',
      'Aapke workspace ki aaj ki WhatsApp assistant limit poori ho gayi. Please app use karein ya kal phir try karein.',
    );
  },
  get voiceOff() {
    return tr(
      'Voice notes are not available here yet. Please type your message.',
      'वॉइस नोट अभी यहाँ उपलब्ध नहीं हैं। कृपया लिखकर भेजें।',
      'Voice notes abhi yahan available nahi hain. Please likhkar bhejein.',
    );
  },
  get voiceExpired() {
    return tr(
      'I could not open that voice note any more. Please record it again.',
      'वह वॉइस नोट अब नहीं खुल रहा। कृपया फिर रिकॉर्ड करें।',
      'Woh voice note ab nahi khul raha. Please phir record karein.',
    );
  },
  voiceTooLong: (seconds: number) =>
    tr(
      `That voice note is too long. Please keep it under ${seconds} seconds.`,
      `वह वॉइस नोट बहुत लंबा है। कृपया ${seconds} सेकंड से कम रखें।`,
      `Woh voice note bahut lamba hai. Please ${seconds} second se kam rakhein.`,
    ),
  get voiceUnreadable() {
    return tr(
      'I could not read that audio. Please record a voice note or type your message.',
      'वह ऑडियो समझ नहीं आया। कृपया वॉइस नोट रिकॉर्ड करें या लिखकर भेजें।',
      'Woh audio samajh nahi aaya. Please voice note record karein ya likhkar bhejein.',
    );
  },
  get voiceEmpty() {
    return tr(
      'I could not hear any words in that voice note. Please try again or type your message.',
      'उस वॉइस नोट में कोई शब्द सुनाई नहीं दिया। फिर कोशिश करें या लिखकर भेजें।',
      'Us voice note mein koi shabd sunai nahi diya. Phir try karein ya likhkar bhejein.',
    );
  },
  get voiceUnavailable() {
    return tr(
      'Voice notes cannot be read for your workspace right now. Please type your message.',
      'आपके वर्कस्पेस में अभी वॉइस नोट नहीं पढ़े जा सकते। कृपया लिखकर भेजें।',
      'Aapke workspace mein abhi voice note nahi padhe ja sakte. Please likhkar bhejein.',
    );
  },
  get failed() {
    return tr(
      'Something went wrong and your message was not handled. Please send it again.',
      'कुछ गड़बड़ हुई और आपका संदेश पूरा नहीं हुआ। कृपया फिर भेजें।',
      'Kuch gadbad hui aur aapka message handle nahi hua. Please phir bhejein.',
    );
  },
};
