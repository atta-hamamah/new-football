// Why a Wi-Fi game is over for us. Phones tell each other with a code, and each says it in its own language.

import { inEnglish, t } from '../i18n';
import type { ByeMsg } from './protocol';

export const GOODBYES = ['version', 'started', 'full', 'hostLeft', 'lost'] as const;
export type Goodbye = (typeof GOODBYES)[number];

/** What the host sends. The words are for versions of the game from before there were codes: they show what they are sent. */
export const goodbye = (code: Goodbye): ByeMsg => ({ code, reason: inEnglish(`goodbye.${code}`) });

/** In words, for whoever is told. An older host only sends words. */
export function farewell(why: string): string {
  const code = GOODBYES.find((c) => c === why);
  return code ? t(`goodbye.${code}`) : why;
}
