import type {
  CatalogMember,
  DraftCatalog,
  DraftWarning,
  ResolvedDraft,
} from '../../tasks/ai/ai-task-drafting';
import { plainName } from './whatsapp-assistant-router';

export interface IdeaDraft {
  title: string;
  summary: string;
  category: string;
}

/** A numbered question. `value` is what the chosen number means, fixed when the question is sent. */
export interface Choice {
  kind: 'INTENT' | 'ASSIGNEE';
  options: Array<{ value: string | null; label: string }>;
}

type Item = { title: string; ref: string | null; link: string };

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
  const day = new Intl.DateTimeFormat('en-GB', {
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
    const asAssignee = task.assigneeIds.some((id) => alike.some((m) => m.id === id));
    if (!asAssignee && (task.assigneeIds.length || !notes.includes(name))) continue;
    return alike.slice(0, 8).map((m) => ({
      value: m.id,
      label: line(m.detail ? `${m.name} (${m.detail})` : m.name, 80),
    }));
  }
  return [];
}

const answerLine = (verb: string, code: string) => [
  '',
  `Reply 1 to ${verb}, 2 to cancel.`,
  `To change it: EDIT ${code} and what to change.`,
  `Draft ${code}, valid for 15 minutes.`,
];

/** Shows every field that will be saved, so nothing is created that the person did not see. */
export function taskPreview(
  d: ResolvedDraft,
  c: DraftCatalog,
  workspace: string,
  notes: string[],
  code: string,
): string {
  const name = (rows: ReadonlyArray<{ id: string; name: string }>, id: string | null) =>
    rows.find((r) => r.id === id)?.name;
  const who = d.assigneeIds.map((id) =>
    id === c.selfId ? 'You' : (name(c.members, id) ?? 'A member'),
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
    'Review task',
    `Workspace: ${plainName(workspace)}`,
    ...(project ? [`Project: ${line(project, 80)}`] : []),
    ...(department ? [`Department: ${line(department, 80)}`] : []),
    `Title: ${line(d.title, 255)}`,
    ...(d.description ? [`Details: ${block(d.description, 700)}`] : []),
    ...list('Objectives', d.objectives),
    ...list('Deliverables', d.deliverables),
    ...list('Acceptance', d.acceptanceCriteria),
    ...list('Checklist', d.checklist),
    ...list(
      'Subtasks',
      d.subtasks.map((s) =>
        s.assigneeId
          ? `${s.title} (${s.assigneeId === c.selfId ? 'you' : (name(c.members, s.assigneeId) ?? 'a member')})`
          : s.title,
      ),
    ),
    `Assignee: ${who.length ? who.map((w) => line(w, 60)).join(', ') : 'Nobody'}`,
    ...(d.startDate
      ? [`Start: ${readableDue(d.startDate, '').split(',').slice(0, 2).join(',')}`]
      : []),
    `Due: ${d.dueDate ? `${readableDue(d.dueDate, d.dueTime ?? c.defaultDueTime)} (${c.timezone})${d.dueTime ? '' : ', workspace default time'}` : 'No due date'}`,
    ...(d.recurrence
      ? [
          `Repeats: ${human(d.recurrence.type)}${d.recurrence.interval > 1 ? `, every ${d.recurrence.interval}` : ''}${d.recurrence.daysOfWeek.length ? ` (${d.recurrence.daysOfWeek.map((x) => human(x.slice(0, 3))).join(', ')})` : ''}`,
        ]
      : []),
    `Priority: ${human(d.priority)}`,
    ...(d.taskType !== 'TASK' ? [`Type: ${human(d.taskType)}`] : []),
    ...(d.estimatedMinutes ? [`Estimate: ${d.estimatedMinutes} minutes`] : []),
    ...(tags.length ? [`Tags: ${line(tags.join(', '), 160)}`] : []),
    ...fields,
    ...(proof.length ? [`Proof needed: ${proof.join(', ')}`] : []),
    ...notes.map((n) => `Note: ${n}`),
    ...answerLine('create', code),
  ].join('\n');
}

export function ideaPreview(i: IdeaDraft, workspace: string, code: string): string {
  return [
    'Review idea',
    `Workspace: ${plainName(workspace)}`,
    `Title: ${line(i.title, 255)}`,
    `Summary: ${block(i.summary, 1200)}`,
    `Category: ${human(i.category)}`,
    'Visible to: only you, until you share it in the app',
    ...answerLine('save', code),
  ].join('\n');
}

const drafts = (open: Array<{ code: string; title: string }>) =>
  open.map((d) => `${d.code}: ${line(d.title, 60)}`);
const result = (head: string, i: Item) =>
  [`${head}: ${line(i.title, 160)}${i.ref ? ` (${i.ref})` : ''}`, ...(i.link ? [i.link] : [])].join(
    '\n',
  );

export const DRAFT_REPLIES = {
  question: (question: string, options: Choice['options'], code: string) =>
    [
      question,
      ...options.map((o, n) => `${n + 1}. ${o.label}`),
      `Reply with the number, or CANCEL ${code}. Valid for 15 minutes.`,
    ].join('\n'),
  needsChange: (title: string, problems: string[], code: string) =>
    [
      `"${line(title, 80)}" cannot be created yet:`,
      ...problems.slice(0, 5).map((p) => `• ${line(p, 180)}`),
      `Reply EDIT ${code} and the missing details, or CANCEL ${code}.`,
    ].join('\n'),
  whichDraft: (open: Array<{ code: string; title: string }>) =>
    [
      `You have ${open.length} drafts waiting:`,
      ...drafts(open),
      `Add the code, for example: CONFIRM ${open[0].code} or CANCEL ${open[0].code}`,
    ].join('\n'),
  tooMany: (open: Array<{ code: string; title: string }>) =>
    [
      'Please confirm or cancel some drafts first. Your last message was not saved.',
      ...drafts(open),
      `For example: CONFIRM ${open[0].code} or CANCEL ${open[0].code}`,
    ].join('\n'),
  unknownCode: (code: string) =>
    `${code} is not a current draft. If you changed the draft, use the code in the latest message.`,
  answeredTooEarly: (code: string) =>
    `The draft has changed since you wrote that. Please check the latest message, then reply CONFIRM ${code} or CANCEL ${code}.`,
  notConfirmed: (code: string) =>
    `Draft ${code} is still waiting. Reply CONFIRM ${code} to create it or CANCEL ${code}.`,
  oneOrTwo: (code: string) => `Please reply 1 to confirm draft ${code} or 2 to cancel it.`,
  whatToChange: (code: string) => `What should change? For example: EDIT ${code} due Friday 5 pm`,
  oneAtATime: (titles: string[]) =>
    [
      `I found more than one task, starting with:`,
      ...titles.map((t) => `• ${line(t, 100)}`),
      'Please send them one at a time. Nothing was created.',
    ].join('\n'),
  tooDetailed:
    'This task has too many details to review here. Please create it in the app, or send a shorter version. Nothing was created.',
  tooShort: 'Please say a little more, for example: task Call the client tomorrow at 4 pm',
  outOfScope:
    'I can create tasks and ideas and list your tasks. Start with "task" or "idea", or send "help".',
  noTasks: (workspace: string) =>
    `You cannot create tasks in ${plainName(workspace)}. You can send an idea instead.`,
  noIdeas: (workspace: string) =>
    `You cannot create ideas in ${plainName(workspace)}. You can send a task instead.`,
  aiUnavailable:
    'AI drafting is not available in this workspace right now. Please use the app. Nothing was created.',
  noLongerAllowed: 'You can no longer do this in that workspace. Nothing was created.',
  brokenDraft: 'The draft could not be read. Please send it again.',
  checking: 'This is still being processed. Send STATUS in a minute to see the result.',
  expired: (title: string) =>
    `The draft "${line(title, 60)}" has expired and nothing was created. Send RESUME to see it again.`,
  failed: (why: string | null) =>
    `Nothing was created.${why && why !== 'NOT_CREATED' ? ` ${line(why, 400)}` : ' Please send it again.'}`,
  taskCreated: (i: Item) => result('Task created', i),
  ideaSaved: (i: Item) => result('Idea saved', i),
  approvalPending: (i: Item) => result('Created, waiting for approval', i),
} as const;
