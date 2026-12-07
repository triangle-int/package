/**
 * Talking on the map: what you say shows as a bubble over your character.
 * Players within HEAR_RADIUS_M read it; anyone else looking at that spot sees "...".
 */
export const HEAR_RADIUS_M = 300;
export const CHAT_MAX_LENGTH = 120;
/** How long a bubble stays over a player. */
export const BUBBLE_MS = 8_000;
/** At least this long between two things one player says. */
export const CHAT_COOLDOWN_MS = 2_500;
/** Typing your own words unlocks at this level (stored, 0-based: 2 shows as Level 3). Quick lines work from the start. */
export const CHAT_FREE_TEXT_LEVEL = 2;

/** One-tap lines anyone can say, from level 1. */
export const QUICK_LINES = {
  hi: '👋 Hi',
  trade: '🤝 Want to trade?',
  cheap: '🔥 Cheap here!',
  thanks: '🙏 Thanks',
  ok: '👍',
  lol: '😂'
} as const;
export type QuickLine = keyof typeof QUICK_LINES;
export const isQuickLine = (v: unknown): v is QuickLine => typeof v === 'string' && Object.hasOwn(QUICK_LINES, v);

// Swear words, Russian and English, as patterns over one word (lower case, look-alike
// Latin letters folded to Cyrillic first, so "xуй" is caught too). Most roots only
// count at the start of a word or after a common prefix, so "оскорблять" and
// "ребаланс" stay clean.
const PREFIX = '(?:^|^на|^по|^о|^за|^вы|^у|^от|^до|^раз|^при|^недо|^пере|^с|^объ|^подъ|^въ|^разъ)';
const CYR = [
  `${PREFIX}ху[йеёияю]`,
  'пизд|пезд',
  `${PREFIX}(?:е|ё)б(?:а|л|у|н|ы|и|о|ё)`,
  '^бля',
  '^сук(?:а|и|е|у|ой|ин)',
  '^сучк|^сучар',
  '^муд(?:ак|ил|о[зх])',
  '^пид(?:о|а)?р',
  '^гандон|^гондон',
  '^шлюх',
  '^залуп',
  '^др(?:о|а)ч',
  '^хер(?:ня|ов)?$'
].map((r) => new RegExp(r));
const LAT = ['fuck', '^shit', '^bitch', 'cunt', 'nigg', '^fag', '^whore', '^dick$', '^pussy'].map((r) => new RegExp(r));
const LOOKALIKE: Record<string, string> = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', k: 'к', m: 'м', t: 'т', b: 'б', h: 'н', '3': 'з', '0': 'о', '@': 'а' };
const fold = (s: string) => s.replace(/[aeopcxykmtbh30@]/g, (ch) => LOOKALIKE[ch] ?? ch);

/** Replaces each swear word with asterisks. */
export function censor(text: string): string {
  return text.replace(/[\p{L}\p{N}@]+/gu, (word) => {
    const low = word.toLowerCase();
    // Mixed Latin and Cyrillic is a trick; all-Latin is English.
    const cyr = /[а-яё]/.test(low) ? fold(low) : null;
    const bad = LAT.some((r) => r.test(low)) || (cyr != null && CYR.some((r) => r.test(cyr)));
    return bad ? '*'.repeat(word.length) : word;
  });
}

/** Trims, squeezes spaces, cuts to the limit and strips control characters. Empty means nothing to say. */
export function cleanChat(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX_LENGTH);
}

/** A letter flies across the map: a short hop next door, up to 12 s across a country. */
export const letterFlightMs = (metres: number) => Math.round(Math.min(12_000, 2_500 + (metres / 1000) * 150));
/** Letters, like typed words, unlock at CHAT_FREE_TEXT_LEVEL. */
export const LETTER_MAX_LENGTH = 500;
