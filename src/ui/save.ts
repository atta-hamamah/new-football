// Per-device save data. Storage may be unavailable (private mode), so all access is guarded.

const KEY = 'spot-kick:v1';

export interface DailyResult {
  date: string;
  wins: number;
  champion: boolean;
  results: boolean[];
}

export interface SaveData {
  bestWins: number;
  titles: number;
  runs: number;
  muted: boolean;
  daily: DailyResult | null;
  playerName: string;
  /** What the player's team plays: style, attack and defence (see match/tactics.ts). */
  tactics: { style: string; attack: string; defence: string };
}

const fresh = (): SaveData => ({
  bestWins: 0,
  titles: 0,
  runs: 0,
  muted: false,
  daily: null,
  playerName: '',
  tactics: { style: 'balanced', attack: 'standard', defence: 'standard' },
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

export function todayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}
