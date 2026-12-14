import { AsyncLocalStorage } from 'async_hooks';

/** English, Hindi in Devanagari, and Hindi in Latin letters as people type it on WhatsApp. */
export type AssistantLanguage = 'en' | 'hi' | 'hinglish';
export const ASSISTANT_LANGUAGES: readonly AssistantLanguage[] = ['en', 'hi', 'hinglish'];
export const isLanguage = (v: unknown): v is AssistantLanguage =>
  (ASSISTANT_LANGUAGES as readonly unknown[]).includes(v);

const current = new AsyncLocalStorage<AssistantLanguage>();

/** Everything written inside `fn` uses this language. Outside of a conversation the language is English. */
export const inLanguage = <T>(language: AssistantLanguage, fn: () => T): T =>
  current.run(language, fn);
export const language = (): AssistantLanguage => current.getStore() ?? 'en';

/** The wording for the current conversation. */
export const tr = (en: string, hi: string, hinglish: string): string =>
  ({ en, hi, hinglish })[language()];
/** For dates. Hinglish readers get English month names. */
export const dateLocale = (): string => (language() === 'hi' ? 'hi-IN' : 'en-GB');

const HINGLISH = new Set(
  (
    'hai hain hoon hu tha thi karna karni karne karo kardo krdo karke kar kal aaj parso mujhe mera mere meri ' +
    'mereko apna apne apni kya kaun kaunsa kab kaha kahan nahi nahin mat aur ya ek ka ki ke ko se tak liye ' +
    'chahiye dikhao dikha batao bata banao bana bhejo bhej jaldi shaam subah baje wala wali wale sab kuch ' +
    'abhi phir haan bhai pehla pehle dusra doosra kaam badal badlo rakho lagao deni dena lena'
  ).split(' '),
);
const ENGLISH = new Set(
  (
    'the a an to my me is are was be please and or for with by on at of in it this that what which show create ' +
    'make call send new add assign mark update change need should have i we you can will before after until'
  ).split(' '),
);

/** The language of a message, or null when it is too short to tell ("1", "menu", a name). */
export function detectLanguage(text: string | null | undefined): AssistantLanguage | null {
  const s = String(text || '');
  if (/[ऀ-ॿ]/.test(s)) return 'hi';
  const words = s.toLowerCase().match(/[a-z]+/g) ?? [];
  const hinglish = words.filter((w) => HINGLISH.has(w)).length;
  const english = words.filter((w) => ENGLISH.has(w)).length;
  if (hinglish >= 2 && hinglish >= english) return 'hinglish';
  return english >= 2 && english > hinglish ? 'en' : null;
}
