import type {
  CatalogMember,
  DraftCatalog,
  DraftWarning,
  ResolvedDraft,
} from '../../tasks/ai/ai-task-drafting';
import { dateLocale, tr } from './whatsapp-assistant-language';
import { plainName } from './whatsapp-assistant-router';
import type { AssistantInteractivePayload, AssistantReplyDraft } from './whatsapp-assistant.types';

export interface IdeaDraft {
  title: string;
  summary: string;
  category: string;
}

/** A numbered question. `value` is what the chosen number means, fixed when the question is sent. */
export interface Choice {
  kind: 'INTENT' | 'ASSIGNEE' | 'TASK';
  options: Array<{ value: string | null; label: string }>;
}

type Item = { title: string; ref: string | null; link: string; detail?: string };

const line = (s: string, max = 200): string => {
  const t = s
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const block = (s: string, max: number): string => {
  const t = s
    .replace(/[*~`#]+/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const human = (s: string): string => {
  const t = s.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** "2026-12-18" + "18:00" as people read it. The date is already in the workspace's time zone. */
export function readableDue(date: string, time: string): string {
  const d = new Date(`${date}T${/^\d{2}:\d{2}$/.test(time) ? time : '00:00'}:00Z`);
  const day = new Intl.DateTimeFormat(dateLocale(), {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
  return `${day}, ${clock}`;
}

/** Things the person should know that do not block creation. Gaps they can see in the preview are left out. */
export function taskNotes(warnings: ReadonlyArray<DraftWarning>): string[] {
  const obvious = new Set([
    'MISSING_TITLE',
    'MISSING_ASSIGNEE',
    'MISSING_DUE_DATE',
    'AMBIGUOUS_ASSIGNEE',
    'ASSIGN_NOT_ALLOWED',
    'NOT_PROJECT_MEMBER',
  ]);
  return [
    ...new Set(
      warnings
        .filter((w) => w.severity !== 'error' && !obvious.has(w.code) && !/workload/i.test(w.code))
        .map((w) => line(w.message, 180)),
    ),
  ];
}

/**
 * People who share the first name the message used for the assignee. Empty when the full name was written, or when
 * the name is only mentioned in the work itself ("call Rahul").
 */
export function ambiguousAssignees(
  instruction: string,
  task: Pick<ResolvedDraft, 'assigneeIds' | 'warnings'>,
  members: ReadonlyArray<CatalogMember>,
): Choice['options'] {
  const first = (name: string) => name.trim().toLowerCase().split(/\s+/)[0] || '';
  const said = instruction.toLowerCase();
  const words = new Set(said.split(/[^\p{L}\p{M}\p{N}]+/u));
  const notes = task.warnings
    .filter((w) => w.code === 'AI_NOTE')
    .map((w) => w.message.toLowerCase())
    .join(' ');
  for (const name of new Set(members.map((m) => first(m.name)))) {
    if (name.length < 2 || !words.has(name)) continue;
    const alike = members.filter((m) => first(m.name) === name);
    if (alike.length < 2) continue;
    const full = alike.filter(
      (m) => m.name.trim().toLowerCase() !== name && said.includes(m.name.trim().toLowerCase()),
    );
    if (full.length) continue;
    // The drafter leaves an ambiguous spoken name unassigned and flags it; that still asks who was meant
    const flagged = task.warnings.some((w) => w.code === 'AMBIGUOUS_ASSIGNEE');
    const asAssignee =
      flagged || task.assigneeIds.some((id) => alike.some((m) => m.id === id));
    if (!asAssignee && (task.assigneeIds.length || !notes.includes(name))) continue;
    return alike.slice(0, 8).map((m) => ({
      value: m.id,
      label: line(m.detail ? `${m.name} (${m.detail})` : m.name, 80),
    }));
  }
  return [];
}

/** One message in both forms. The text says everything the buttons do, so it works on its own. */
export interface Rendered {
  text: string;
  interactive: AssistantInteractivePayload | null;
}

const MENU = {
  'new-task': () => tr('Create task', 'टास्क बनाएँ', 'Task banayein'),
  tasks: () => tr('My tasks', 'मेरे टास्क', 'Mere tasks'),
  today: () => tr("Today's priorities", 'आज के काम', 'Aaj ke kaam'),
  overdue: () => tr('Overdue tasks', 'समय निकल चुके टास्क', 'Overdue tasks'),
  'new-idea': () => tr('Capture idea', 'आइडिया लिखें', 'Idea likhein'),
  ideas: () => tr('My ideas', 'मेरे आइडिया', 'Mere ideas'),
  workspace: () => tr('Switch workspace', 'वर्कस्पेस बदलें', 'Workspace badlein'),
  help: () => tr('Help and commands', 'मदद', 'Help'),
  resume: () => tr('Open draft again', 'ड्राफ्ट फिर खोलें', 'Draft phir kholein'),
  menu: () => tr('Menu', 'मेनू', 'Menu'),
} satisfies Record<string, () => string>;
export type MenuItem = keyof typeof MENU;
/** A command that shows something or asks a question. None of them changes data, so an old button is harmless. */
export const menuOption = (id: MenuItem): { id: string; title: string } => ({
  id: `m:${id}`,
  title: MENU[id](),
});

const choose = () => tr('Choose', 'चुनें', 'Chunein');

/** The same message with buttons for what usually comes next. The text stays as it is: every button can be typed. */
export function offer(
  reply: AssistantReplyDraft,
  options: Array<MenuItem | { id: string; title: string }>,
): AssistantReplyDraft {
  if (reply.interactive || !options.length) return reply;
  return {
    ...reply,
    interactive: {
      kind: 'BUTTONS',
      bodyText: reply.text,
      listButton: choose(),
      options: options.slice(0, 3).map((o) => (typeof o === 'string' ? menuOption(o) : o)),
    },
  };
}

/** Several drafts are open: tapping one shows it again with its own answers. */
export const draftList = (
  heading: string,
  open: ReadonlyArray<{ code: string; title: string }>,
): AssistantInteractivePayload => ({
  kind: 'LIST',
  bodyText: heading,
  listButton: tr('Choose a draft', 'ड्राफ्ट चुनें', 'Draft chunein'),
  options: open.map((d) => ({ id: `d:${d.code}:show`, title: d.title, description: d.code })),
});

const back = (code: string) => ({
  id: `d:${code}:show`,
  title: tr('Back to draft', 'ड्राफ्ट पर वापस', 'Draft par wapas'),
});

/** The usual corrections of a task draft, one tap each. Anything else is typed. */
export function quickEdits(code: string): AssistantInteractivePayload {
  const due = tr('Deadline', 'समय सीमा', 'Deadline');
  const priority = tr('Priority', 'प्राथमिकता', 'Priority');
  const other = tr('Other', 'और', 'Aur');
  const row = (what: string, title: string, section: string) => ({
    id: `d:${code}:e-${what}`,
    title,
    section,
  });
  return {
    kind: 'LIST',
    bodyText: tr(
      'What should change? Choose below, or type it, for example: deadline Friday 5 pm',
      'क्या बदलना है? नीचे से चुनें या लिखें, जैसे: deadline Friday 5 pm',
      'Kya badalna hai? Neeche se chunein ya likhein, jaise: deadline Friday 5 pm',
    ),
    listButton: tr('Choose a change', 'बदलाव चुनें', 'Badlaav chunein'),
    options: [
      row('today', tr('Due today', 'आज तक', 'Aaj tak'), due),
      row('tomorrow', tr('Due tomorrow', 'कल तक', 'Kal tak'), due),
      row('nodue', tr('No deadline', 'कोई समय सीमा नहीं', 'Koi deadline nahi'), due),
      row('urgent', tr('Urgent', 'बहुत ज़रूरी', 'Urgent'), priority),
      row('high', tr('High', 'ज़्यादा', 'High'), priority),
      row('medium', tr('Medium', 'सामान्य', 'Medium'), priority),
      row('low', tr('Low', 'कम', 'Low'), priority),
      row('me', tr('Assign to me', 'मुझे दें', 'Mujhe dein'), other),
      { ...back(code), section: other },
    ],
  };
}

/** An idea has little to choose from, so its changes are typed. */
export const ideaEdit = (text: string, code: string): AssistantInteractivePayload => ({
  kind: 'BUTTONS',
  bodyText: text,
  options: [back(code)],
});

/** A draft that cannot be created yet: add what is missing, or drop it. */
export function incomplete(title: string, problems: string[], code: string): Rendered {
  const text = DRAFT_REPLIES.needsChange(title, problems, code);
  return {
    text,
    interactive: {
      kind: 'BUTTONS',
      bodyText: text.split('\n').slice(0, -1).join('\n'),
      listButton: choose(),
      options: [
        { id: `d:${code}:edit`, title: tr('Edit details', 'बदलें', 'Badlein') },
        { id: `d:${code}:no`, title: tr('Cancel', 'रद्द करें', 'Cancel karein') },
      ],
    },
  };
}

export type ConfirmKind = 'TASK' | 'IDEA' | 'COMPLETE' | 'START';

/**
 * A draft with its answers. Button ids name the draft's current code: a code belongs to one person, one number and
 * one version, works until it expires and is used once, so an old button does nothing.
 */
export function withAnswers(
  body: string,
  kind: ConfirmKind,
  code: string,
  asTask = false,
): Rendered {
  const change = kind === 'COMPLETE' || kind === 'START';
  const yes =
    kind === 'TASK'
      ? tr('Confirm & create', 'पक्का करें', 'Confirm karein')
      : kind === 'IDEA'
        ? tr('Save idea', 'आइडिया सहेजें', 'Idea save karein')
        : tr('Confirm', 'पक्का करें', 'Confirm karein');
  const no = tr('Cancel', 'रद्द करें', 'Cancel karein');
  const verb =
    kind === 'TASK'
      ? tr('create', 'बनाने', 'banane')
      : kind === 'IDEA'
        ? tr('save', 'सहेजने', 'save karne')
        : tr('confirm', 'पक्का करने', 'confirm karne');
  return {
    text: [
      body,
      '',
      tr(
        `Reply 1 to ${verb}, 2 to cancel${asTask ? ', 3 to make it a task' : ''}.`,
        `${verb} के लिए 1, रद्द करने के लिए 2${asTask ? ', टास्क बनाने के लिए 3' : ''} भेजें।`,
        `${verb} ke liye 1, cancel ke liye 2${asTask ? ', task banane ke liye 3' : ''} bhejein.`,
      ),
      ...(change
        ? []
        : [
            tr(
              `To change it: EDIT ${code} and what to change.`,
              `बदलने के लिए: EDIT ${code} और क्या बदलना है।`,
              `Badalne ke liye: EDIT ${code} aur kya badalna hai.`,
            ),
          ]),
      tr(
        `Draft ${code}, valid for 15 minutes.`,
        `ड्राफ्ट ${code}, 15 मिनट तक मान्य।`,
        `Draft ${code}, 15 minute tak valid.`,
      ),
    ].join('\n'),
    interactive: {
      kind: 'BUTTONS',
      bodyText: body,
      listButton: choose(),
      footer: change
        ? tr('Valid for 15 minutes', '15 मिनट तक मान्य', '15 minute tak valid')
        : tr(
            'Type a change to edit · valid for 15 minutes',
            'बदलाव लिखकर भेजें · 15 मिनट तक मान्य',
            'Badlaav likhkar bhejein · 15 minute tak valid',
          ),
      options: [
        { id: `d:${code}:ok`, title: yes },
        ...(asTask
          ? [{ id: `d:${code}:task`, title: tr('Create as task', 'टास्क बनाएँ', 'Task banayein') }]
          : change
            ? []
            : [{ id: `d:${code}:edit`, title: tr('Edit details', 'बदलें', 'Badlein') }]),
        { id: `d:${code}:no`, title: no },
      ],
    },
  };
}

/** A numbered question about a draft. Option ids are positions; what they stand for stays in the database. */
export function askChoice(question: string, options: Choice['options'], code: string): Rendered {
  return {
    text: DRAFT_REPLIES.question(question, options, code),
    interactive: {
      kind: options.length <= 3 && options.every((o) => o.label.length <= 20) ? 'BUTTONS' : 'LIST',
      listButton: choose(),
      bodyText: question,
      options: options.map((o, i) => {
        const [name, detail] = o.label.split(/ \((.+)\)$/);
        return {
          id: `d:${code}:${i + 1}`,
          title: name,
          ...(detail ? { description: detail } : {}),
        };
      }),
    },
  };
}

/** Shows every field that will be saved, so nothing is created that the person did not see. */
export function taskPreview(
  d: ResolvedDraft,
  c: DraftCatalog,
  workspace: string,
  notes: string[],
): string {
  const name = (rows: ReadonlyArray<{ id: string; name: string }>, id: string | null) =>
    rows.find((r) => r.id === id)?.name;
  const who = d.assigneeIds.map((id) =>
    id === c.selfId ? tr('You', 'आप', 'Aap') : (name(c.members, id) ?? 'A member'),
  );
  const project = name(c.projects, d.projectId);
  const department = name(c.departments, d.departmentId);
  const tags = [
    ...d.labelIds.map((id) => name(c.labels, id)).filter(Boolean),
    ...d.newTags.map((t) => `${t} (new)`),
  ];
  const fields = d.customFieldValues.map((v) => {
    const f = c.customFields.find((x) => x.id === v.customFieldId);
    return `${line(f?.name ?? 'Field', 40)}: ${line(f?.options.find((o) => o.key === v.value)?.label ?? v.value, 80)}`;
  });
  const proof = d.proof
    ? Object.entries(d.proof)
        .filter(([, on]) => on)
        .map(([k]) => human(k.replace(/([A-Z])/g, ' $1')))
    : [];
  const list = (title: string, items: string[]) =>
    items.length ? [`${title}:`, ...items.map((i) => `• ${line(i, 120)}`)] : [];
  return [
    `*${tr('Review task', 'टास्क देख लें', 'Task dekh lein')}*`,
    `${tr('Workspace', 'वर्कस्पेस', 'Workspace')}: ${plainName(workspace)}`,
    ...(project ? [`${tr('Project', 'प्रोजेक्ट', 'Project')}: ${line(project, 80)}`] : []),
    ...(department ? [`${tr('Department', 'विभाग', 'Department')}: ${line(department, 80)}`] : []),
    `${tr('Title', 'शीर्षक', 'Title')}: ${line(d.title, 255)}`,
    ...(d.description
      ? [`${tr('Details', 'विवरण', 'Details')}: ${block(d.description, 700)}`]
      : []),
    ...list(tr('Objectives', 'उद्देश्य', 'Objectives'), d.objectives),
    ...list(tr('Deliverables', 'परिणाम', 'Deliverables'), d.deliverables),
    ...list(tr('Acceptance', 'स्वीकृति', 'Acceptance'), d.acceptanceCriteria),
    ...list(tr('Checklist', 'चेकलिस्ट', 'Checklist'), d.checklist),
    ...list(
      tr('Subtasks', 'उप-टास्क', 'Subtasks'),
      d.subtasks.map((s) =>
        s.assigneeId
          ? `${s.title} (${s.assigneeId === c.selfId ? 'you' : (name(c.members, s.assigneeId) ?? 'a member')})`
          : s.title,
      ),
    ),
    `${tr('Assignee', 'ज़िम्मेदार', 'Assignee')}: ${who.length ? who.map((w) => line(w, 60)).join(', ') : tr('Nobody', 'कोई नहीं', 'Koi nahi')}`,
    ...(d.startDate
      ? [
          `${tr('Start', 'शुरू', 'Start')}: ${readableDue(d.startDate, '').split(',').slice(0, 2).join(',')}`,
        ]
      : []),
    `${tr('Due', 'कब तक', 'Due')}: ${d.dueDate ? `${readableDue(d.dueDate, d.dueTime ?? c.defaultDueTime)} (${c.timezone})${d.dueTime ? '' : ', workspace default time'}` : tr('No due date', 'कोई तारीख नहीं', 'Koi date nahi')}`,
    ...(d.recurrence
      ? [
          `Repeats: ${human(d.recurrence.type)}${d.recurrence.interval > 1 ? `, every ${d.recurrence.interval}` : ''}${d.recurrence.daysOfWeek.length ? ` (${d.recurrence.daysOfWeek.map((x) => human(x.slice(0, 3))).join(', ')})` : ''}`,
        ]
      : []),
    `${tr('Priority', 'प्राथमिकता', 'Priority')}: ${human(d.priority)}`,
    ...(d.taskType !== 'TASK' ? [`Type: ${human(d.taskType)}`] : []),
    ...(d.estimatedMinutes ? [`Estimate: ${d.estimatedMinutes} minutes`] : []),
    ...(tags.length ? [`Tags: ${line(tags.join(', '), 160)}`] : []),
    ...fields,
    ...(proof.length ? [`Proof needed: ${proof.join(', ')}`] : []),
    ...notes.map((n) => `${tr('Note', 'ध्यान दें', 'Note')}: ${n}`),
  ].join('\n');
}

export function ideaPreview(i: IdeaDraft, workspace: string): string {
  return [
    `*${tr('Review idea', 'आइडिया देख लें', 'Idea dekh lein')}*`,
    `${tr('Workspace', 'वर्कस्पेस', 'Workspace')}: ${plainName(workspace)}`,
    `${tr('Title', 'शीर्षक', 'Title')}: ${line(i.title, 255)}`,
    `${tr('Summary', 'सारांश', 'Summary')}: ${block(i.summary, 1200)}`,
    `${tr('Category', 'श्रेणी', 'Category')}: ${human(i.category)}`,
    tr(
      'Visible to: only you, until you share it in the app',
      'सिर्फ आपको दिखेगा, जब तक आप ऐप में शेयर न करें',
      'Sirf aapko dikhega, jab tak aap app mein share na karein',
    ),
  ].join('\n');
}

/** What will happen to an existing task. Nothing else about it changes. */
export function changePreview(
  verb: 'COMPLETE' | 'START',
  task: { title: string; ref: string | null },
  workspace: string,
): string {
  return [
    `*${
      verb === 'COMPLETE'
        ? tr('Mark this task as done?', 'इस टास्क को पूरा मानें?', 'Is task ko complete karein?')
        : tr('Start this task?', 'यह टास्क शुरू करें?', 'Yeh task shuru karein?')
    }*`,
    `${line(task.title, 200)}${task.ref ? ` (${task.ref})` : ''}`,
    `${tr('Workspace', 'वर्कस्पेस', 'Workspace')}: ${plainName(workspace)}`,
  ].join('\n');
}

const drafts = (open: Array<{ code: string; title: string }>) =>
  open.map((d) => `${d.code}: ${line(d.title, 60)}`);
const result = (head: string, i: Item) =>
  [
    `*${head}*`,
    `${line(i.title, 160)}${i.ref ? ` (${i.ref})` : ''}`,
    ...(i.detail ? [i.detail] : []),
    ...(i.link ? [i.link] : []),
  ].join('\n');

export const DRAFT_REPLIES = {
  question: (question: string, options: Choice['options'], code: string) =>
    [
      question,
      ...options.map((o, n) => `${n + 1}. ${o.label}`),
      tr(
        `Reply with the number, or CANCEL ${code}. Valid for 15 minutes.`,
        `नंबर भेजें, या CANCEL ${code}। 15 मिनट तक मान्य।`,
        `Number bhejein, ya CANCEL ${code}. 15 minute tak valid.`,
      ),
    ].join('\n'),
  needsChange: (title: string, problems: string[], code: string) =>
    [
      tr(
        `"${line(title, 80)}" cannot be created yet:`,
        `"${line(title, 80)}" अभी नहीं बन सकता:`,
        `"${line(title, 80)}" abhi nahi ban sakta:`,
      ),
      ...problems.slice(0, 5).map((p) => `• ${line(p, 180)}`),
      tr(
        `Reply EDIT ${code} and the missing details, or CANCEL ${code}.`,
        `EDIT ${code} और छूटी हुई जानकारी भेजें, या CANCEL ${code}।`,
        `EDIT ${code} aur missing details bhejein, ya CANCEL ${code}.`,
      ),
    ].join('\n'),
  whichDraft: (open: Array<{ code: string; title: string }>) =>
    [
      tr(
        `You have ${open.length} drafts waiting:`,
        `आपके ${open.length} ड्राफ्ट बाकी हैं:`,
        `Aapke ${open.length} drafts pending hain:`,
      ),
      ...drafts(open),
      tr(
        `Add the code, for example: CONFIRM ${open[0].code} or CANCEL ${open[0].code}`,
        `कोड के साथ भेजें, जैसे: CONFIRM ${open[0].code} या CANCEL ${open[0].code}`,
        `Code ke saath bhejein, jaise: CONFIRM ${open[0].code} ya CANCEL ${open[0].code}`,
      ),
    ].join('\n'),
  tooMany: (open: Array<{ code: string; title: string }>) =>
    [
      tr(
        'Please confirm or cancel some drafts first. Your last message was not saved.',
        'पहले कुछ ड्राफ्ट पक्के या रद्द करें। आपका आखिरी संदेश सहेजा नहीं गया।',
        'Pehle kuch drafts confirm ya cancel karein. Aapka aakhri message save nahi hua.',
      ),
      ...drafts(open),
      tr(
        `For example: CONFIRM ${open[0].code} or CANCEL ${open[0].code}`,
        `जैसे: CONFIRM ${open[0].code} या CANCEL ${open[0].code}`,
        `Jaise: CONFIRM ${open[0].code} ya CANCEL ${open[0].code}`,
      ),
    ].join('\n'),
  unknownCode: (code: string) =>
    tr(
      `${code} is not a current draft. If you changed the draft, use the latest message.`,
      `${code} मौजूदा ड्राफ्ट नहीं है। अगर आपने ड्राफ्ट बदला है, तो सबसे नया संदेश इस्तेमाल करें।`,
      `${code} current draft nahi hai. Agar aapne draft badla hai, to sabse naya message use karein.`,
    ),
  answeredTooEarly: (code: string) =>
    tr(
      `The draft has changed since you wrote that. Please check the latest message, then reply CONFIRM ${code} or CANCEL ${code}.`,
      `आपके लिखने के बाद ड्राफ्ट बदल गया। नया संदेश देखकर CONFIRM ${code} या CANCEL ${code} भेजें।`,
      `Aapke likhne ke baad draft badal gaya. Naya message dekhkar CONFIRM ${code} ya CANCEL ${code} bhejein.`,
    ),
  notConfirmed: (code: string) =>
    tr(
      `Draft ${code} is still waiting. Reply CONFIRM ${code} or CANCEL ${code}.`,
      `ड्राफ्ट ${code} अभी बाकी है। CONFIRM ${code} या CANCEL ${code} भेजें।`,
      `Draft ${code} abhi pending hai. CONFIRM ${code} ya CANCEL ${code} bhejein.`,
    ),
  oneOrTwo: (code: string) =>
    tr(
      `Please reply 1 to confirm draft ${code} or 2 to cancel it.`,
      `ड्राफ्ट ${code} पक्का करने के लिए 1, रद्द करने के लिए 2 भेजें।`,
      `Draft ${code} confirm karne ke liye 1, cancel ke liye 2 bhejein.`,
    ),
  whatToChange: (code: string) =>
    tr(
      `What should change in draft ${code}? For example: high priority, deadline Friday 5 pm`,
      `ड्राफ्ट ${code} में क्या बदलना है? जैसे: high priority, deadline Friday 5 pm`,
      `Draft ${code} mein kya badalna hai? Jaise: high priority, deadline Friday 5 pm`,
    ),
  oneAtATime: (titles: string[]) =>
    [
      tr(
        'I found more than one task, starting with:',
        'एक से ज़्यादा टास्क मिले, जैसे:',
        'Ek se zyada task mile, jaise:',
      ),
      ...titles.map((t) => `• ${line(t, 100)}`),
      tr(
        'Please send them one at a time. Nothing was created.',
        'कृपया एक-एक करके भेजें। कुछ नहीं बनाया गया।',
        'Please ek-ek karke bhejein. Kuch nahi banaya gaya.',
      ),
    ].join('\n'),
  get tooDetailed() {
    return tr(
      'This task has too many details to review here. Please create it in the app, or send a shorter version. Nothing was created.',
      'इस टास्क में यहाँ दिखाने के लिए बहुत ज़्यादा जानकारी है। ऐप में बनाएँ या छोटा करके भेजें। कुछ नहीं बनाया गया।',
      'Is task mein yahan dikhane ke liye bahut zyada details hain. App mein banayein ya chhota karke bhejein. Kuch nahi banaya gaya.',
    );
  },
  get tooShort() {
    return tr(
      'Please say a little more, for example: task Call the client tomorrow at 4 pm',
      'थोड़ा और बताएँ, जैसे: task कल शाम 4 बजे क्लाइंट को कॉल करना है',
      'Thoda aur batayein, jaise: task Kal 4 pm client ko call karna hai',
    );
  },
  get outOfScope() {
    return tr(
      'I can create tasks and ideas, show your tasks, and start or complete them. Send "menu" to see the options.',
      'मैं टास्क और आइडिया बना सकता हूँ, आपके टास्क दिखा सकता हूँ, और उन्हें शुरू या पूरा कर सकता हूँ। विकल्प देखने के लिए "menu" भेजें।',
      'Main task aur idea bana sakta hoon, aapke tasks dikha sakta hoon, aur unhe shuru ya complete kar sakta hoon. Options ke liye "menu" bhejein.',
    );
  },
  noTasks: (workspace: string) =>
    tr(
      `You cannot create tasks in ${plainName(workspace)}. You can send an idea instead.`,
      `आप ${plainName(workspace)} में टास्क नहीं बना सकते। आप आइडिया भेज सकते हैं।`,
      `Aap ${plainName(workspace)} mein task nahi bana sakte. Aap idea bhej sakte hain.`,
    ),
  noIdeas: (workspace: string) =>
    tr(
      `You cannot create ideas in ${plainName(workspace)}. You can send a task instead.`,
      `आप ${plainName(workspace)} में आइडिया नहीं बना सकते। आप टास्क भेज सकते हैं।`,
      `Aap ${plainName(workspace)} mein idea nahi bana sakte. Aap task bhej sakte hain.`,
    ),
  get aiUnavailable() {
    return tr(
      'AI drafting is not available in this workspace right now. Please use the app. Nothing was created.',
      'इस वर्कस्पेस में अभी AI ड्राफ्ट उपलब्ध नहीं है। कृपया ऐप इस्तेमाल करें। कुछ नहीं बनाया गया।',
      'Is workspace mein abhi AI draft available nahi hai. Please app use karein. Kuch nahi banaya gaya.',
    );
  },
  get noLongerAllowed() {
    return tr(
      'You can no longer do this in that workspace. Nothing was created.',
      'आप उस वर्कस्पेस में अब यह नहीं कर सकते। कुछ नहीं बनाया गया।',
      'Aap us workspace mein ab yeh nahi kar sakte. Kuch nahi banaya gaya.',
    );
  },
  get brokenDraft() {
    return tr(
      'The draft could not be read. Please send it again.',
      'ड्राफ्ट नहीं पढ़ा जा सका। कृपया फिर भेजें।',
      'Draft nahi padha ja saka. Please phir bhejein.',
    );
  },
  get checking() {
    return tr(
      'This is still being processed. Send STATUS in a minute to see the result.',
      'इस पर अभी काम चल रहा है। नतीजा देखने के लिए एक मिनट में STATUS भेजें।',
      'Is par abhi kaam chal raha hai. Result ke liye ek minute mein STATUS bhejein.',
    );
  },
  expired: (title: string) =>
    tr(
      `The draft "${line(title, 60)}" has expired and nothing was created. Send RESUME to see it again.`,
      `ड्राफ्ट "${line(title, 60)}" का समय निकल गया, कुछ नहीं बनाया गया। फिर देखने के लिए RESUME भेजें।`,
      `Draft "${line(title, 60)}" ka time nikal gaya, kuch nahi banaya gaya. Phir dekhne ke liye RESUME bhejein.`,
    ),
  expiredChange: (title: string) =>
    tr(
      `The request for "${line(title, 60)}" has expired. The task was not changed.`,
      `"${line(title, 60)}" के अनुरोध का समय निकल गया। टास्क में कुछ नहीं बदला।`,
      `"${line(title, 60)}" ki request ka time nikal gaya. Task mein kuch nahi badla.`,
    ),
  failed: (why: string | null) => {
    const nothing = tr('Nothing was created.', 'कुछ नहीं बनाया गया।', 'Kuch nahi banaya gaya.');
    return why && why !== 'NOT_CREATED'
      ? `${nothing} ${line(why, 400)}`
      : `${nothing} ${tr('Your draft is kept: send RESUME to try again.', 'आपका ड्राफ्ट रखा हुआ है: फिर कोशिश के लिए RESUME भेजें।', 'Aapka draft rakha hua hai: phir try karne ke liye RESUME bhejein.')}`;
  },
  changeFailed: (why: string | null, link: string) =>
    [
      `${tr('The task was not changed.', 'टास्क में कुछ नहीं बदला।', 'Task mein kuch nahi badla.')}${why && why !== 'NOT_CHANGED' ? ` ${line(why, 400)}` : ''}`,
      ...(link ? [link] : []),
    ].join('\n'),
  taskCreated: (i: Item) => result(tr('Task created', 'टास्क बन गया', 'Task ban gaya'), i),
  ideaSaved: (i: Item) => result(tr('Idea saved', 'आइडिया सहेज लिया', 'Idea save ho gaya'), i),
  taskCompleted: (i: Item) =>
    result(tr('Task completed', 'टास्क पूरा हुआ', 'Task complete ho gaya'), i),
  taskStarted: (i: Item) => result(tr('Task started', 'टास्क शुरू हुआ', 'Task shuru ho gaya'), i),
  approvalPending: (i: Item) =>
    result(
      tr('Created, waiting for approval', 'बन गया, मंज़ूरी बाकी है', 'Ban gaya, approval pending hai'),
      i,
    ),
  changePending: (i: Item) =>
    result(
      tr(
        'Sent for approval. The task has not changed yet.',
        'मंज़ूरी के लिए भेजा गया। टास्क अभी नहीं बदला है।',
        'Approval ke liye bheja gaya. Task abhi nahi badla hai.',
      ),
      i,
    ),
};
