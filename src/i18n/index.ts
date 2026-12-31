/// <reference types="vite/client" />
// Every text the player sees comes from here: t('home.howTo') looks it up in the language being played. The texts are in
// locales/, one file for each language. English is part of the game, the others are fetched when they are needed, and
// whatever is missing in one of them is shown in English.
//
// In a text:
//   {name}           is replaced by the value given for it
//   {controls.pass}  is replaced by that other text, so a button is called the same everywhere
//   { "one": ..., "other": ... } instead of a text: chosen by the number n, by the language's own rules (Intl.PluralRules:
//                    zero, one, two, few, many, other). "=3" is for exactly 3 and comes first.

import { type Language, LANGUAGE_CODES, LANGUAGES } from './languages';
import en from './locales/en.json';

export { type Language, LANGUAGE_CODES, LANGUAGES } from './languages';

/** A text that depends on a number. */
type Plural = { other: string } & { [form: string]: string };
type Paths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string | { other: string } ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every text there is, as a path into the English file: a typo does not compile. */
export type Key = Paths<typeof en>;
export type Params = Readonly<Record<string, string | number>>;

const files = import.meta.glob<{ default: unknown }>(['./locales/*.json', '!./locales/en.json']);

let now: Language = 'en';
let texts: unknown = en;
let cardinal = new Intl.PluralRules('en');
let ordinals = new Intl.PluralRules('en', { type: 'ordinal' });

export const language = (): Language => now;
export const isRtl = (): boolean => LANGUAGES[now].dir === 'rtl';

/** The best of our languages for somebody who likes these, best first ('ar-JO' will do with 'ar'). */
export function bestLanguage(wanted: readonly string[]): Language {
  for (const w of wanted) {
    const code = w.toLowerCase();
    const hit = LANGUAGE_CODES.find((l) => code === l.toLowerCase()) ?? LANGUAGE_CODES.find((l) => code.split('-')[0] === l.toLowerCase());
    if (hit) return hit;
  }
  return 'en';
}

/** What was picked in the menu, or else the phone's own language. */
export function startLanguage(picked: string): Language {
  return LANGUAGE_CODES.find((l) => l === picked) ?? bestLanguage(typeof navigator === 'undefined' ? [] : navigator.languages);
}

/** Switches to a language. Screens drawn before stay as they are: draw them again. */
export async function setLanguage(l: Language): Promise<void> {
  let next: unknown = en;
  if (l !== 'en') {
    try {
      next = (await files[`./locales/${l}.json`]()).default;
    } catch {
      return; // can't be fetched: better the language we have
    }
  }
  now = l;
  texts = next;
  // Digits as in the scores and on the shirts, whatever the language.
  cardinal = new Intl.PluralRules(l);
  ordinals = new Intl.PluralRules(l, { type: 'ordinal' });
  if (typeof document === 'undefined') return;
  document.documentElement.lang = l;
  document.documentElement.dir = LANGUAGES[l].dir;
  // What is in index.html itself.
  for (const el of document.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = t(el.dataset.i18n as Key);
}

function find(from: unknown, key: string): string | Plural | undefined {
  let at = from;
  for (const k of key.split('.')) at = (at as Record<string, unknown> | undefined)?.[k];
  return typeof at === 'string' || typeof (at as Plural | undefined)?.other === 'string' ? (at as string | Plural) : undefined;
}

const RTL_LETTER = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LTR_LETTER = /[A-Za-z\u00c0-\u024f\u0370-\u052f]/;

/** A name written the other way round from the text it goes into must not turn that text about: it is set apart (Unicode isolates). */
function apart(v: string | number): string {
  const s = String(v);
  return typeof v === 'string' && (isRtl() ? LTR_LETTER : RTL_LETTER).test(s) ? `\u2068${s}\u2069` : s;
}

function fill(m: string | Plural, params: Params, rules: Intl.PluralRules): string {
  const n = Number(params.n);
  const s = typeof m === 'string' ? m : (m[`=${n}`] ?? m[rules.select(n)] ?? m.other);
  return s.replace(/\{([\w.]+)\}/g, (whole, name: string) =>
    name in params ? apart(params[name]) : name.includes('.') ? t(name as Key, params) : whole,
  );
}

/** The text for `key` in the language being played. */
export function t(key: Key, params: Params = {}): string {
  const m = find(texts, key) ?? find(en, key);
  return m === undefined ? key : fill(m, params, cardinal);
}

/** The same in English, whatever is being played: for a phone that may not have our texts. */
export const inEnglish = (key: Key): string => fill(find(en, key) ?? key, {}, cardinal);

/** 1st, 2nd, 3rd... */
export const nth = (n: number): string => fill(find(texts, 'nth') ?? en.nth, { n }, ordinals);

/** All capitals, in languages that have them. */
export const upper = (s: string): string => s.toLocaleUpperCase(now);

/** Two scores with a dash: mine is always on the left, as on the scoreboard. */
export const score = (a: number, b: number): string => (isRtl() ? `\u2066${a} – ${b}\u2069` : `${a} – ${b}`);

/** Whether something is written in letters that run from right to left (and join up: they are not spaced out or slanted). */
export const isRtlText = (s: string): boolean => RTL_LETTER.test(s);

/** For text drawn on a canvas, which does not know which way the page runs. */
export const onCanvas = (s: string): string => (isRtlText(s) ? `\u2067${s}\u2069` : s);
