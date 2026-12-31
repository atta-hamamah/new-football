// What a team's tactics are called, in the language being played.

import { t } from '../i18n';
import type { Extra, TeamTactics } from './tactics';

/** The layers with one choice each. */
export type Layer = Exclude<keyof TeamTactics, 'extras'>;

const word = <W extends 'name' | 'blurb'>(now: TeamTactics, layer: Layer, w: W): string =>
  layer === 'style'
    ? t(`tactics.style.${now.style}.${w}`)
    : layer === 'attack'
      ? t(`tactics.attack.${now.attack}.${w}`)
      : t(`tactics.defence.${now.defence}.${w}`);

/** The name of what is picked in one layer, and what it does. */
export const nameIn = (now: TeamTactics, layer: Layer): string => word(now, layer, 'name');
export const blurbIn = (now: TeamTactics, layer: Layer): string => word(now, layer, 'blurb');
export const extraName = (e: Extra): string => t(`tactics.extras.${e}.name`);

/** The name of the mix of attack and defence plans, and how many extras are on. */
export function identityOf(now: TeamTactics): string {
  const name = t(`tactics.mix.${now.attack}.${now.defence}`);
  return now.extras.length ? t('tactics.more', { name, n: now.extras.length }) : name;
}

/** Everything a team plays, by name: style, plans (not 'standard'), extras. */
export function namesOf(now: TeamTactics): string[] {
  return [
    nameIn(now, 'style'),
    ...(now.attack === 'standard' ? [] : [nameIn(now, 'attack')]),
    ...(now.defence === 'standard' ? [] : [nameIn(now, 'defence')]),
    ...now.extras.map(extraName),
  ];
}
