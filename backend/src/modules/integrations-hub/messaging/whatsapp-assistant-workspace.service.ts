import { HttpException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  getDayBoundsInTimeZone,
  getZonedParts,
  normalizeTimeZone,
} from '../../../common/utils/timezone-date.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { WEB_URL } from '../core/hub-util';
import { dateLocale, tr } from './whatsapp-assistant-language';
import { menuOption, MenuItem, offer } from './whatsapp-assistant-preview';
import {
  plainName,
  REPLIES,
  TASK_KEY,
  TaskFilter,
  taskPosition,
  TaskVerb,
} from './whatsapp-assistant-router';
import { AssistantChannelContext, AssistantReplyDraft } from './whatsapp-assistant.types';
import { EligibleWorkspace } from './whatsapp-identity.service';
import { WhatsAppSessionService } from './whatsapp-session.service';

const PAGE = 5;
/** Enough to count and to find a task by its words; the app shows the rest. */
const MAX_TASKS = 200;

export interface TaskRow {
  id: string;
  title: string;
  ref: string | null;
  due: Date | null;
  category: string;
  status: string;
  priority: string;
  project: string | null;
}
interface Option {
  id: string;
  title: string;
  description?: string;
  /** Like `description`, for lists only: in the numbered text it would be noise. */
  hint?: string;
  section?: string;
}

/** Who is asking, where, and through which number. */
export interface Place {
  channel: AssistantChannelContext;
  userId: string;
  workspace: EligibleWorkspace;
}

/**
 * The read-only side of the assistant: greeting, menu, task lists, task details and ideas. No AI. Everything is read
 * through the existing services as this person, so they see here exactly what they see in the app.
 */
@Injectable()
export class WhatsAppAssistantWorkspaceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly authz: AuthorizationService,
    private readonly sessions: WhatsAppSessionService,
  ) {}

  private svc<T>(path: string, name: string): T {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return this.moduleRef.get(require(path)[name], { strict: false }) as T;
  }

  // ---- menu -----------------------------------------------------------------------------------------------------

  /** Only what this person can do here. Button ids are commands that show something; none of them changes data. */
  private options(p: Place, drafting: boolean, several: boolean): Option[] {
    const can = p.workspace.capabilities;
    const work = tr('Tasks', 'टास्क', 'Tasks');
    const thoughts = tr('Ideas', 'आइडिया', 'Ideas');
    const more = tr('More', 'और', 'Aur');
    const item = (id: MenuItem, section: string, hint?: string): Option[] => [
      { ...menuOption(id), section, hint },
    ];
    return [
      ...(drafting && can.createTask
        ? item(
            'new-task',
            work,
            tr('Write it in your own words', 'अपने शब्दों में लिखें', 'Apne shabdon mein likhein'),
          )
        : []),
      ...item(
        'tasks',
        work,
        tr('All your open tasks', 'आपके सभी खुले टास्क', 'Aapke saare open tasks'),
      ),
      ...item(
        'today',
        work,
        tr('Due today and overdue', 'आज के और छूटे हुए', 'Aaj ke aur chhoote hue'),
      ),
      ...item('overdue', work, tr('Past the due date', 'समय निकल चुका है', 'Jinka time nikal gaya')),
      ...(drafting && can.createIdea
        ? item(
            'new-idea',
            thoughts,
            tr('Save a thought for later', 'बाद के लिए सहेजें', 'Baad ke liye save karein'),
          )
        : []),
      ...(can.createIdea ? item('ideas', thoughts) : []),
      ...(several ? item('workspace', more) : []),
      ...item('help', more),
    ];
  }

  menu(p: Place, drafting: boolean, several: boolean, heading?: string): AssistantReplyDraft {
    return numbered(
      'HELP',
      heading ??
        `*${plainName(p.workspace.name)}*\n${tr('What would you like to do?', 'क्या करना चाहेंगे?', 'Kya karna chahenge?')}`,
      this.options(p, drafting, several),
      tr(
        'Reply with a number, or just type or say what you need.',
        'नंबर भेजें, या जो चाहिए वह लिखें या बोलें।',
        'Number bhejein, ya jo chahiye woh likhein ya bolein.',
      ),
      tr('Open menu', 'मेनू खोलें', 'Menu kholein'),
    );
  }

  /** The first hello of a conversation: name, workspace and real numbers. A second hello is just the menu. */
  async greeting(p: Place, drafting: boolean, several: boolean): Promise<AssistantReplyDraft> {
    if (!(await this.sessions.firstGreeting(p.channel, p.userId)))
      return this.menu(p, drafting, several);
    const [user, zone] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: p.userId },
        select: { displayName: true, timezone: true },
      }),
      this.zone(p.workspace.id),
    ]);
    // "UTC" is the column default, not a choice, so the workspace's time zone is the better guess
    const hour = getZonedParts(
      new Date(),
      normalizeTimeZone(user?.timezone && user.timezone !== 'UTC' ? user.timezone : zone),
    ).hour;
    const hello =
      hour < 12
        ? tr('Good morning', 'सुप्रभात', 'Good morning')
        : hour < 17
          ? tr('Good afternoon', 'नमस्ते', 'Good afternoon')
          : tr('Good evening', 'शुभ संध्या', 'Good evening');
    const name = (user?.displayName || '').trim().split(/\s+/)[0];
    const open = await this.load(p, 'OPEN');
    const lines = [
      `*${hello}${name ? `, ${plainName(name)}` : ''}!*`,
      `*${plainName(p.workspace.name)}*`,
    ];
    if (open) {
      const { today, overdue } = this.split(open, zone);
      lines.push(
        tr(
          `${open.length} open ${open.length === 1 ? 'task' : 'tasks'} · ${today.length} due today · ${overdue.length} overdue`,
          `${open.length} खुले टास्क · ${today.length} आज · ${overdue.length} का समय निकल चुका`,
          `${open.length} open tasks · ${today.length} aaj due · ${overdue.length} overdue`,
        ),
      );
    }
    return this.menu(p, drafting, several, lines.join('\n'));
  }

  // ---- tasks ----------------------------------------------------------------------------------------------------

  async list(p: Place, filter: TaskFilter, offset = 0): Promise<AssistantReplyDraft> {
    const rows = await this.load(p, filter);
    if (!rows) return { purpose: 'STATUS', text: REPLIES.myTasksOff };
    const name = plainName(p.workspace.name);
    const zone = await this.zone(p.workspace.id);
    const { today, overdue } = this.split(rows, zone);
    // Today's priorities are what is due today and what should already have been done
    const wanted =
      filter === 'TODAY' ? [...overdue, ...today] : filter === 'OVERDUE' ? overdue : rows;
    if (!wanted.length) {
      return {
        purpose: 'ACTION_RESULT',
        text: {
          OPEN: tr(
            `You have no open tasks in ${name}.`,
            `${name} में आपका कोई खुला टास्क नहीं है।`,
            `${name} mein aapka koi open task nahi hai.`,
          ),
          TODAY: tr(
            `Nothing is due today in ${name}.`,
            `${name} में आज कुछ बाकी नहीं है।`,
            `${name} mein aaj kuch due nahi hai.`,
          ),
          OVERDUE: tr(
            `Nothing is overdue in ${name}.`,
            `${name} में किसी टास्क का समय नहीं निकला है।`,
            `${name} mein kuch overdue nahi hai.`,
          ),
          DONE: tr(
            `No completed tasks yet in ${name}.`,
            `${name} में अभी कोई पूरा टास्क नहीं है।`,
            `${name} mein abhi koi completed task nahi hai.`,
          ),
        }[filter],
      };
    }
    const from = offset < wanted.length ? offset : 0;
    const page = wanted.slice(from, from + PAGE);
    const group = (t: TaskRow): string | undefined =>
      filter === 'DONE'
        ? undefined
        : overdue.includes(t)
          ? tr('Overdue', 'समय निकल चुका', 'Overdue')
          : today.includes(t)
            ? tr('Due today', 'आज तक', 'Aaj due')
            : tr('Later', 'बाद में', 'Baad mein');
    const more = wanted.length > from + PAGE;
    const id = await this.sessions.rememberTasks(p.channel, p.userId, {
      workspaceId: p.workspace.id,
      filter,
      offset: from,
      taskIds: page.map((t) => t.id),
    });
    const title = {
      OPEN: tr('Your open tasks', 'आपके खुले टास्क', 'Aapke open tasks'),
      TODAY: tr("Today's priorities", 'आज के काम', 'Aaj ke kaam'),
      OVERDUE: tr('Overdue tasks', 'समय निकल चुके टास्क', 'Overdue tasks'),
      DONE: tr('Recently completed', 'हाल में पूरे हुए', 'Haal mein complete hue'),
    }[filter];
    const count =
      wanted.length > PAGE
        ? ` (${from + 1}-${from + page.length} / ${wanted.length >= MAX_TASKS ? `${MAX_TASKS}+` : wanted.length})`
        : '';
    return numbered(
      'ACTION_RESULT',
      `*${title}*${count}\n${name}`,
      [
        ...page.map((t, i) => ({
          id: `t:${id}:${i + 1}`,
          title: plainName(t.title),
          description: this.when(t, zone),
          section: group(t),
        })),
        ...(more
          ? [
              {
                id: `t:${id}:more`,
                title: tr('Show more', 'और दिखाएँ', 'Aur dikhayein'),
                section: tr('More', 'और', 'Aur'),
              },
            ]
          : []),
      ],
      tr(
        'Reply with a number for details.',
        'विवरण के लिए नंबर भेजें।',
        'Details ke liye number bhejein.',
      ),
      tr('Choose a task', 'टास्क चुनें', 'Task chunein'),
    );
  }

  async more(p: Place, listId: string): Promise<AssistantReplyDraft | null> {
    const refs = await this.sessions.tasks(p.channel, p.userId, listId);
    return refs?.filter ? this.list(p, refs.filter, refs.offset + PAGE) : null;
  }

  row(p: Place, taskId: string): Promise<TaskRow | null> {
    return this.read(p, taskId);
  }

  async details(p: Place, taskId: string): Promise<AssistantReplyDraft> {
    const t = await this.read(p, taskId);
    if (!t) return { purpose: 'CLARIFY', text: this.notFound() };
    const zone = await this.zone(p.workspace.id);
    const id = await this.sessions.rememberTasks(p.channel, p.userId, {
      workspaceId: p.workspace.id,
      filter: null,
      offset: 0,
      taskIds: [t.id],
    });
    const verbs = await this.verbs(p, t);
    const due = t.due
      ? this.day(t.due, zone, true)
      : tr('No due date', 'कोई तारीख नहीं', 'Koi date nahi');
    const body = [
      `*${plainName(t.title)}*${t.ref ? ` (${t.ref})` : ''}`,
      `${tr('Status', 'स्थिति', 'Status')}: ${plainName(t.status)}`,
      `${tr('Due', 'कब तक', 'Due')}: ${due}`,
      `${tr('Priority', 'प्राथमिकता', 'Priority')}: ${t.priority.charAt(0)}${t.priority.slice(1).toLowerCase()}`,
      ...(t.project ? [`${tr('Project', 'प्रोजेक्ट', 'Project')}: ${plainName(t.project)}`] : []),
      `${WEB_URL()}/tasks/${encodeURIComponent(t.id)}`,
    ].join('\n');
    const options: Option[] = [
      ...(verbs.includes('START')
        ? [{ id: `x:start:${id}:1`, title: tr('Start', 'शुरू करें', 'Shuru karein') }]
        : []),
      ...(verbs.includes('COMPLETE')
        ? [{ id: `x:complete:${id}:1`, title: tr('Mark as done', 'पूरा हुआ', 'Complete karein') }]
        : []),
      menuOption('tasks'),
    ];
    return numbered('ACTION_RESULT', body, options);
  }

  mayChange(p: Place, verb: 'START' | 'COMPLETE'): Promise<boolean> | false {
    return (
      p.workspace.settings.manageTasks &&
      this.authz.can(p.userId, verb === 'START' ? 'task.update' : 'task.complete', {
        workspaceId: p.workspace.id,
      })
    );
  }

  changesOff(): string {
    return tr(
      'You cannot start or complete tasks from WhatsApp in this workspace. Please use the app.',
      'इस वर्कस्पेस में आप WhatsApp से टास्क शुरू या पूरा नहीं कर सकते। कृपया ऐप इस्तेमाल करें।',
      'Is workspace mein aap WhatsApp se task start ya complete nahi kar sakte. Please app use karein.',
    );
  }

  private async verbs(p: Place, t: TaskRow): Promise<Array<'START' | 'COMPLETE'>> {
    if (!['NOT_STARTED', 'ACTIVE'].includes(t.category)) return [];
    const [start, complete] = await Promise.all([
      t.category === 'NOT_STARTED' && this.mayChange(p, 'START'),
      this.mayChange(p, 'COMPLETE'),
    ]);
    return [...(start ? (['START'] as const) : []), ...(complete ? (['COMPLETE'] as const) : [])];
  }

  /**
   * The tasks a person can mean: a position in the list shown last, a task key, or words of the title among their own
   * tasks. More than one result is a question for the caller, never a guess.
   */
  async find(p: Place, ref: string, verb: TaskVerb): Promise<TaskRow[]> {
    const position = taskPosition(ref);
    if (position !== null) {
      const refs = await this.sessions.tasks(p.channel, p.userId);
      if (!refs || refs.workspaceId !== p.workspace.id) return [];
      const id = refs.taskIds[position === -1 ? refs.taskIds.length - 1 : position - 1];
      const t = id ? await this.read(p, id) : null;
      return t ? [t] : [];
    }
    const key = ref.trim().match(new RegExp(`^(?:task\\s+)?(${TASK_KEY})$`, 'i'))?.[1];
    if (key) {
      const row = await this.prisma.task.findFirst({
        where: { workspaceId: p.workspace.id, taskKey: key.toUpperCase(), deletedAt: null },
        select: { id: true },
      });
      const t = row ? await this.read(p, row.id) : null;
      return t ? [t] : [];
    }
    const words = wordsOf(ref);
    if (!words.length) return [];
    const mine = [
      ...((await this.load(p, 'OPEN')) ?? []),
      ...(verb === 'DETAILS' ? ((await this.load(p, 'DONE')) ?? []) : []),
    ];
    const hits = mine.filter((t) => {
      const title = new Set(wordsOf(t.title));
      return words.every((w) => title.has(w));
    });
    const exact = hits.filter((t) => wordsOf(t.title).length === words.length);
    return exact.length ? exact : hits;
  }

  /** Several matches for a question that changes nothing: show them as a list. */
  async choose(p: Place, rows: TaskRow[]): Promise<AssistantReplyDraft> {
    const zone = await this.zone(p.workspace.id);
    const page = rows.slice(0, 9);
    const id = await this.sessions.rememberTasks(p.channel, p.userId, {
      workspaceId: p.workspace.id,
      filter: null,
      offset: 0,
      taskIds: page.map((t) => t.id),
    });
    return numbered(
      'ACTION_RESULT',
      tr('Which task do you mean?', 'कौन सा टास्क?', 'Kaunsa task?'),
      page.map((t, i) => ({
        id: `t:${id}:${i + 1}`,
        title: plainName(t.title),
        description: this.when(t, zone),
      })),
      undefined,
      tr('Choose a task', 'टास्क चुनें', 'Task chunein'),
    );
  }

  /** One wording for "does not exist" and "not yours to see". */
  notFound(): string {
    return tr(
      'I could not find that task among the ones you can open. Send "my tasks" to see your list.',
      'आपके टास्क में वह नहीं मिला। अपनी सूची देखने के लिए "my tasks" भेजें।',
      'Aapke tasks mein woh nahi mila. Apni list dekhne ke liye "my tasks" bhejein.',
    );
  }

  already(t: TaskRow, verb: 'START' | 'COMPLETE'): string | null {
    const title = plainName(t.title);
    if (t.category === 'DONE')
      return tr(
        `"${title}" is already completed.`,
        `"${title}" पहले ही पूरा हो चुका है।`,
        `"${title}" pehle hi complete ho chuka hai.`,
      );
    if (t.category === 'CANCELLED')
      return tr(
        `"${title}" was cancelled. Please open the app to change it.`,
        `"${title}" रद्द किया जा चुका है। बदलने के लिए ऐप खोलें।`,
        `"${title}" cancel ho chuka hai. Badalne ke liye app kholein.`,
      );
    return verb === 'START' && t.category === 'ACTIVE'
      ? tr(
          `"${title}" is already in progress.`,
          `"${title}" पर काम पहले से चल रहा है।`,
          `"${title}" par kaam pehle se chal raha hai.`,
        )
      : null;
  }

  // ---- ideas ----------------------------------------------------------------------------------------------------

  async ideas(p: Place): Promise<AssistantReplyDraft> {
    const name = plainName(p.workspace.name);
    let items: Array<{ title: string }>;
    let total: number;
    try {
      const r = await this.svc<any>('../../ideas/services/ideas.service', 'IdeasService').list(
        p.userId,
        p.workspace.id,
        { scope: 'mine', limit: PAGE, page: 1 },
      );
      items = r.items;
      total = r.meta.total;
    } catch (err) {
      if (!(err instanceof HttpException) || err.getStatus() !== 403) throw err;
      return {
        purpose: 'STATUS',
        text: tr(
          `Ideas are not available to you in ${name}.`,
          `${name} में आइडिया आपके लिए उपलब्ध नहीं हैं।`,
          `${name} mein ideas aapke liye available nahi hain.`,
        ),
      };
    }
    const text = items.length
      ? [
          `*${tr('Your ideas', 'आपके आइडिया', 'Aapke ideas')}*${total > items.length ? ` (${items.length} / ${total})` : ''}`,
          name,
          ...items.map((i) => `• ${plainName(i.title)}`),
          `${WEB_URL()}/ideas`,
        ].join('\n')
      : tr(
          `You have no ideas in ${name} yet. Send one any time, starting with "idea".`,
          `${name} में अभी आपका कोई आइडिया नहीं है। "idea" लिखकर कभी भी भेजें।`,
          `${name} mein abhi aapka koi idea nahi hai. "idea" likhkar kabhi bhi bhejein.`,
        );
    return offer({ purpose: 'ACTION_RESULT', text }, [
      ...(p.workspace.capabilities.createIdea ? (['new-idea'] as const) : []),
      'tasks',
      'menu',
    ]);
  }

  // ---- reading --------------------------------------------------------------------------------------------------

  /** This person's own tasks, soonest first (or latest completed first). Null when they may not see tasks. */
  private async load(p: Place, filter: TaskFilter): Promise<TaskRow[] | null> {
    const tasks = this.svc<any>('../../tasks/services/tasks.service', 'TasksService');
    const done = filter === 'DONE';
    const query = async (statusCategory: string): Promise<any[]> => {
      const r = await tasks.queryTasks(p.userId, {
        workspaceId: p.workspace.id,
        scope: 'MINE',
        mineMode: 'ASSIGNED_TO_ME',
        statusCategory,
        sortBy: done ? 'completedAt' : 'dueDate',
        sortDirection: done ? 'desc' : 'asc',
        limit: done ? 20 : MAX_TASKS,
      });
      return Array.isArray(r) ? r : (r?.data ?? r?.items ?? []);
    };
    try {
      const found = (
        await Promise.all((done ? ['DONE'] : ['ACTIVE', 'NOT_STARTED']).map(query))
      ).flat();
      const rows = found.map(rowOf);
      return done ? rows : rows.sort((a, b) => time(a) - time(b));
    } catch (err) {
      if (err instanceof HttpException && err.getStatus() === 403) return null;
      throw err;
    }
  }

  /** One task, only if this person may open it and it is in this workspace. */
  private async read(p: Place, taskId: string): Promise<TaskRow | null> {
    try {
      const t = await this.svc<any>('../../tasks/services/tasks.service', 'TasksService').getTask(
        p.userId,
        taskId,
      );
      return t && t.workspaceId === p.workspace.id ? rowOf(t) : null;
    } catch (err) {
      if (err instanceof HttpException && [403, 404].includes(err.getStatus())) return null;
      throw err;
    }
  }

  private split(rows: TaskRow[], zone: string): { today: TaskRow[]; overdue: TaskRow[] } {
    const now = new Date();
    const { endOfDay } = getDayBoundsInTimeZone(now, zone);
    const open = rows.filter((t) => t.due && t.category !== 'DONE');
    return {
      overdue: open.filter((t) => t.due! < now),
      today: open.filter((t) => t.due! >= now && t.due! <= endOfDay),
    };
  }

  private when(t: TaskRow, zone: string): string {
    const due = t.due
      ? `${tr('due', 'कब तक:', 'due')} ${this.day(t.due, zone)}`
      : tr('no due date', 'कोई तारीख नहीं', 'koi date nahi');
    const late = t.due && t.due < new Date() && ['ACTIVE', 'NOT_STARTED'].includes(t.category);
    return late ? `${due}, ${tr('overdue', 'समय निकल चुका', 'overdue')}` : due;
  }

  private day(d: Date, zone: string, withTime = false): string {
    return new Intl.DateTimeFormat(dateLocale(), {
      timeZone: zone,
      day: 'numeric',
      month: 'short',
      ...(withTime ? { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: true } : {}),
    }).format(d);
  }

  private async zone(workspaceId: string): Promise<string> {
    const w = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    return normalizeTimeZone(w?.timezone || 'UTC');
  }
}

/** The same choices as numbered text and as a list or buttons. */
function numbered(
  purpose: AssistantReplyDraft['purpose'],
  body: string,
  options: Option[],
  footer?: string,
  listButton?: string,
): AssistantReplyDraft {
  return {
    purpose,
    numbered: true,
    text: [
      body,
      ...options.map((o, i) => `${i + 1}. ${o.title}${o.description ? ` (${o.description})` : ''}`),
      ...(footer ? [footer] : []),
    ].join('\n'),
    interactive: {
      kind: listButton ? 'LIST' : 'BUTTONS',
      bodyText: body,
      listButton,
      ...(listButton
        ? {
            footer: tr(
              'Or just type what you need',
              'या जो चाहिए वह लिखें',
              'Ya jo chahiye woh likhein',
            ),
          }
        : {}),
      options: options.map(({ hint, description, ...o }) => ({
        ...o,
        description: description ?? hint,
      })),
    },
  };
}

const rowOf = (t: any): TaskRow => ({
  id: t.id,
  title: String(t.title ?? ''),
  ref: t.taskKey ?? null,
  due: t.dueDate ? new Date(t.dueDate) : null,
  category: t.status?.category ?? 'NOT_STARTED',
  status: t.status?.name ?? '',
  priority: String(t.priority ?? 'MEDIUM'),
  project: t.project?.name ?? null,
});
const time = (t: TaskRow): number => t.due?.getTime() ?? Number.MAX_SAFE_INTEGER;
const FILLER = new Set(
  'the a an my task tasks wala wale wali about of for this that टास्क मेरा मेरे वाला'.split(' '),
);
const wordsOf = (s: string): string[] => [
  ...new Set(
    s
      .toLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .filter((w) => w && !FILLER.has(w)),
  ),
];
