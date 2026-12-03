/**
 * Lightweight script and language detection for English, Hindi, Hinglish and other scripts.
 * It is used to tell the model what it is reading and to record the input language; the model itself
 * handles understanding. No external service and no word lists beyond common Hinglish function words.
 */

export type DetectedLanguage =
  | 'en'
  | 'hi'
  | 'hinglish'
  | 'mixed'
  | 'bn'
  | 'pa'
  | 'gu'
  | 'or'
  | 'ta'
  | 'te'
  | 'kn'
  | 'ml'
  | 'ur'
  | 'ar'
  | 'zh'
  | 'ja'
  | 'ko'
  | 'ru'
  | 'latin'
  | 'und';

const SCRIPTS: Array<[DetectedLanguage, RegExp]> = [
  ['hi', /[ऀ-ॿ]/g], // Devanagari (Hindi, Marathi, Nepali)
  ['bn', /[ঀ-৿]/g],
  ['pa', /[਀-੿]/g],
  ['gu', /[઀-૿]/g],
  ['or', /[଀-୿]/g],
  ['ta', /[஀-௿]/g],
  ['te', /[ఀ-౿]/g],
  ['kn', /[ಀ-೿]/g],
  ['ml', /[ഀ-ൿ]/g],
  ['ar', /[؀-ۿ]/g],
  ['ru', /[Ѐ-ӿ]/g],
  ['ja', /[぀-ヿ]/g],
  ['ko', /[가-힯]/g],
  ['zh', /[一-鿿]/g],
];

/** Common Hindi function words and verbs as written in Latin script. */
const HINGLISH = new Set(
  (
    'hai hain tha thi nahi nahin nhi kya kyun kyon kaise kab kahan karo karna karna kar kiya kijiye karein karenge ' +
    'raha rahi rahe hoga hogi honge mujhe mera meri mere tumhe tumhara aapka aapki aap hum humein hamara ' +
    'ko ka ki ke se mein aur lekin bhi abhi jaldi kal parso aaj sab kuch koi wala wali wale chahiye ' +
    'dena dedo lena bhejo bhejna batao bata banao bana dekho dekhna haan accha acha theek thik yaar bhai ' +
    'kaam karwana karwao krna krdo kr jayega jaega'
  ).split(/\s+/),
);

export function detectLanguage(text: string): DetectedLanguage {
  const sample = (text || '').slice(0, 4000);
  const letters = sample.replace(/[\s\d\p{P}\p{S}]/gu, '');
  if (!letters.length) return 'und';
  const counts = SCRIPTS.map(([lang, re]) => [lang, (sample.match(re) || []).length] as const).sort(
    (a, b) => b[1] - a[1],
  );
  const [topLang, topCount] = counts[0];
  const latin = (sample.match(/[A-Za-z]/g) || []).length;
  if (topCount > 0) {
    // Urdu uses the Arabic script with a few extra letters
    const lang =
      topLang === 'ar' && /[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/.test(sample)
        ? 'ur'
        : topLang;
    const share = topCount / (topCount + latin);
    if (share >= 0.6) return lang;
    if (share >= 0.1) return 'mixed';
  }
  return latinLanguage(sample);
}

function latinLanguage(sample: string): DetectedLanguage {
  const words = sample.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return 'und';
  const hits = words.filter((w) => HINGLISH.has(w)).length;
  if (hits >= 2 && hits / words.length >= 0.12) return 'hinglish';
  const nonAscii = (sample.match(/[À-ɏ]/g) || []).length;
  return nonAscii > words.length * 0.05 ? 'latin' : 'en';
}

const NAMES: Record<string, string> = {
  en: 'English',
  hi: 'Hindi (Devanagari script)',
  hinglish: 'Hinglish (Hindi written in Latin script, often mixed with English)',
  mixed: 'a mix of scripts (for example Hindi and English)',
  bn: 'Bengali',
  pa: 'Punjabi (Gurmukhi)',
  gu: 'Gujarati',
  or: 'Odia',
  ta: 'Tamil',
  te: 'Telugu',
  kn: 'Kannada',
  ml: 'Malayalam',
  ur: 'Urdu',
  ar: 'Arabic',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  ru: 'Russian',
  latin: 'a Latin-script language',
  und: 'an undetermined language',
};

export function languageName(code: string): string {
  return NAMES[code] || code;
}

/** A sentence for prompts that tells the model what language it is reading and how to answer. */
export function languageInstruction(
  detected: DetectedLanguage,
  outputLanguage?: string | null,
): string {
  if (outputLanguage) return `Write the answer in ${describeTarget(outputLanguage)}.`;
  if (detected === 'und') return 'Answer in the language of the input.';
  if (detected === 'hinglish') {
    return 'The input is Hinglish (Hindi in Latin script mixed with English). Answer in natural Hinglish written in Latin script, not Devanagari.';
  }
  if (detected === 'mixed')
    return 'The input mixes languages. Answer in the main language of the input and keep names and terms as written.';
  return `The input is in ${languageName(detected)}. Answer in the same language.`;
}

/** Normalises a target language given by a person or a client: codes, names and "hinglish". */
export function describeTarget(target: string): string {
  const t = target.trim().toLowerCase();
  if (t === 'hinglish') return NAMES.hinglish;
  if (t === 'hi' || t === 'hindi') return NAMES.hi;
  if (t === 'en' || t === 'english') return 'English';
  return NAMES[t] || target.trim();
}

export const TARGET_LANGUAGE_PATTERN = /^[\p{L}][\p{L} ()-]{1,40}$/u;
