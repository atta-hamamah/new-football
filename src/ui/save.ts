// Per-device save data. Storage may be unavailable (private mode), so all access is guarded.

/** From the game's first name: changing it would lose what people have saved. */
const KEY = 'spot-kick:v1';

export interface SaveData {
  muted: boolean;
  playerName: string;
  /** What the player's team plays: style, attack, defence and extras (see match/tactics.ts), checked when it is read. */
  tactics: { style: string; attack: string; defence: string; extras?: readonly string[] };
  /** The season being played (see season/season.ts), checked when it is read. */
  season: unknown;
  /** The language picked in the menu ('' = whatever the phone is set to). */
  language: string;
  /** Has been through the training. */
  trained: boolean;
}

const fresh = (): SaveData => ({
  muted: false,
  playerName: '',
  tactics: { style: 'balanced', attack: 'standard', defence: 'standard' },
  season: null,
  language: '',
  trained: false,
});

export function load(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const { tactic, ...old } = JSON.parse(raw) as Partial<SaveData> & { tactic?: string };
    const d = { ...fresh(), ...old };
    // Saves from before attack and defence plans held the style on its own.
    if (tactic && !old.tactics) d.tactics.style = tactic;
    return d;
  } catch {
    return fresh();
  }
}

export function store(d: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // unavailable: progress lasts for this session only
  }
}

export const save = load();
