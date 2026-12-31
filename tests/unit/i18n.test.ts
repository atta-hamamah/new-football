// The languages: every one is complete, its texts fit where they go, and they are put together by its own rules.

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bestLanguage,
  isRtl,
  type Key,
  language,
  LANGUAGE_CODES,
  LANGUAGES,
  nth,
  onCanvas,
  score,
  setLanguage,
  startLanguage,
  t,
} from '../../src/i18n';
import { farewell, goodbye, GOODBYES } from '../../src/net/farewell';

const DIR = 'src/i18n/locales';
type Text = string | Record<string, string>;
const read = (code: string): unknown => JSON.parse(readFileSync(`${DIR}/${code}.json`, 'utf8'));

/** Every text with its path; one that depends on a number is one text. */
function texts(o: unknown, path = ''): [string, Text][] {
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]): [string, Text][] =>
    typeof v === 'string' || typeof (v as Record<string, unknown>).other === 'string' ? [[path + k, v as Text]] : texts(v, `${path}${k}.`),
  );
}
const forms = (x: Text): string[] => (typeof x === 'string' ? [x] : Object.values(x));
const holes = (x: Text): string[] => [...new Set(forms(x).flatMap((s) => [...s.matchAll(/\{([\w.]+)\}/g)].map((m) => m[1])))];

const english = new Map(texts(read('en')));

afterEach(() => setLanguage('en'));

describe('the language files', () => {
  it('there is one for every language in the list, and none that is not in it', () => {
    expect(readdirSync(DIR).sort()).toEqual(LANGUAGE_CODES.map((l) => `${l}.json`).sort());
  });

  for (const l of LANGUAGE_CODES)
    describe(l, () => {
      const mine = new Map(texts(read(l)));

      it('has every text, and none that nobody asks for', () => {
        expect([...english.keys()].filter((k) => !mine.has(k))).toEqual([]);
        expect([...mine.keys()].filter((k) => !english.has(k))).toEqual([]);
      });

      it('fills in only what the game gives it, and other texts that exist', () => {
        for (const [key, text] of mine) {
          const given = holes(english.get(key)!);
          for (const h of holes(text)) expect(h.includes('.') ? english.has(h) : given.includes(h), `${key}: {${h}}`).toBe(true);
          for (const s of forms(text)) expect(s.trim(), key).not.toBe('');
        }
      });

      it('knows the forms of a number, by the names its rules use', () => {
        const names = new Set([
          ...new Intl.PluralRules(l).resolvedOptions().pluralCategories,
          ...new Intl.PluralRules(l, { type: 'ordinal' }).resolvedOptions().pluralCategories,
        ]);
        for (const [key, text] of mine)
          if (typeof text !== 'string')
            for (const form of Object.keys(text)) expect(names.has(form as never) || /^=\d+$/.test(form), `${key}: ${form}`).toBe(true);
      });

      it('has short names for the buttons and the clubs', () => {
        for (const [key, text] of mine)
          if (/^(controls\.(pass|shoot|long|through|chase|switch|tackle|fever|move)|clubs\.\w+)$/.test(key))
            expect((text as string).length, key).toBeLessThanOrEqual(12);
      });
    });

  it('Arabic is in Arabic', () => {
    for (const [key, text] of texts(read('ar')))
      for (const s of forms(text))
        if (/[A-Za-z]{2}/.test(s.replace(/\{[\w.]+\}/g, ''))) expect(['lobby.appOnly', 'lobby.browser'], key).toContain(key);
  });

  it('what is written in index.html is there too', () => {
    const keys = [...readFileSync('index.html', 'utf8').matchAll(/data-i18n="([\w.]+)"/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(english.has(k)).toBe(true);
  });
});

describe('putting a text together', () => {
  it('in English', () => {
    expect(t('match.passes', { n: 1 })).toBe('1 pass');
    expect(t('match.passes', { n: 7 })).toBe('7 passes');
    expect([1, 2, 3, 4, 8, 11, 12, 13, 21, 22].map(nth)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '8th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
    ]);
    // Buttons are called what they are called.
    expect(t('controls.kickOff')).toBe('Tap PASS to kick off');
    expect(score(2, 1)).toBe('2 – 1');
  });

  it('in Arabic: six forms of a number, and names in other letters set apart', async () => {
    await setLanguage('ar');
    expect(language()).toBe('ar');
    expect(isRtl()).toBe(true);
    expect([1, 2, 3, 5, 11].map((n) => t('lobby.minutes', { n }))).toEqual(['دقيقة', 'دقيقتان', '3 دقائق', '5 دقائق', '11 دقيقة']);
    expect(nth(2)).toBe('الثاني');
    expect(t('season.division', { n: 1 })).toBe('الدرجة الأولى');
    expect(t('controls.kickOff')).toBe('اضغط «تمرير» لبدء اللعب');
    expect(t('lobby.theirGame', { name: 'Sam' })).toBe('مباراة \u2068Sam\u2069');
    expect(t('lobby.theirGame', { name: 'سامي' })).toBe('مباراة سامي');
    // Mine on the left, as on the board.
    expect(score(2, 1)).toBe('\u20662 – 1\u2069');
    expect(onCanvas('هدف!')).toBe('\u2067هدف!\u2069');
    expect(onCanvas('Sam')).toBe('Sam');
  });

  it('a text nobody has is not a crash', () => {
    expect(t('no.such.text' as Key)).toBe('no.such.text');
  });
});

describe('which language', () => {
  it("the phone's, if we speak it, and English if not", () => {
    expect(bestLanguage(['ar-JO', 'en-US'])).toBe('ar');
    expect(bestLanguage(['xx-XX', 'AR'])).toBe('ar');
    expect(bestLanguage(['en-GB', 'ar'])).toBe('en');
    expect(bestLanguage(['xx'])).toBe('en');
    expect(bestLanguage([])).toBe('en');
  });

  it('unless one was picked in the menu', () => {
    expect(startLanguage('ar')).toBe('ar');
    expect(LANGUAGE_CODES).toContain(startLanguage(''));
    expect(LANGUAGE_CODES).toContain(startLanguage('klingon'));
    expect(LANGUAGES.ar.dir).toBe('rtl');
  });
});

describe('goodbyes over Wi-Fi', () => {
  it('travel as a code, and each phone says it in its own language', async () => {
    expect(goodbye('full')).toEqual({ code: 'full', reason: 'Game is full.' });
    await setLanguage('ar');
    // (The words are for older versions: they stay in English.)
    expect(goodbye('full')).toEqual({ code: 'full', reason: 'Game is full.' });
    for (const c of GOODBYES) expect(farewell(c)).toMatch(/[\u0600-\u06ff]/);
    // An older host only sends words.
    expect(farewell('Game is full.')).toBe('Game is full.');
  });
});
