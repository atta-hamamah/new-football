// The languages the game speaks. To add one: copy locales/en.json to locales/<code>.json, translate it, and add a line
// here. Nothing else: it shows up in the language menu, and the tests check that nothing is missing in it.

export const LANGUAGES = {
  en: { name: 'English', dir: 'ltr' },
  ar: { name: 'العربية', dir: 'rtl' },
} as const satisfies Record<string, { name: string; dir: 'ltr' | 'rtl' }>;

/** A language code (BCP 47), as in the name of its file. */
export type Language = keyof typeof LANGUAGES;

export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Language[];
