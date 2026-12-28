// Entry point for the match lab (see matchlab.ts). Matches are shared out over worker processes.
//   npm run lab [-- n]              n matches each: computer v computer, scripted human v each difficulty
//   npm run lab -- clubs [n]        scripted human v every club of the season, n matches each
//   npm run lab -- tactics [n]      every attack plan against every defence plan, n matches a pair
//   npm run lab -- extras [n]       what each extra is worth: a team with it against the same team without, n matches each

import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ATTACK_IDS, DEFENCE_IDS, type Extra, EXTRA_IDS, type TeamTactics } from '../src/match/tactics';
import { CLUBS } from '../src/season/clubs';
import { line, mean, play, type Report } from './matchlab';

interface Job {
  seed: number;
  human?: boolean;
  two?: boolean;
  difficulty?: number;
  plans?: Partial<TeamTactics>[];
  pace?: number;
  plays?: TeamTactics;
}

if (process.send) {
  process.on('message', (jobs: Job[]) => {
    process.send!(jobs.map((j) => play(j.seed, j)));
    process.disconnect();
  });
} else void main();

/** Runs all jobs, keeping a couple of cores free, and returns the reports in order. */
async function runAll(jobs: Job[]): Promise<Report[]> {
  const n = Math.max(1, Math.min(jobs.length, availableParallelism() - 2));
  const out: Report[] = new Array(jobs.length);
  await Promise.all(
    Array.from({ length: n }, (_, w) => {
      const mine = jobs.map((_, i) => i).filter((i) => i % n === w);
      return new Promise<void>((ok, bad) => {
        const c = fork(fileURLToPath(import.meta.url), { execArgv: process.execArgv });
        c.on('message', (rs: Report[]) => {
          rs.forEach((r, k) => (out[mine[k]] = r));
          ok();
        });
        c.on('error', bad);
        c.on('exit', (code) => code && bad(new Error(`worker exited with ${code}`)));
        c.send(mine.map((i) => jobs[i]));
      });
    }),
  );
  return out;
}

/** Goal difference per match for each attack plan (rows) against each defence plan (columns), sides swapped half the time. */
async function tactics(n: number): Promise<void> {
  const t0 = Date.now();
  const jobs: Job[] = [];
  // Name some plans to look at just those: npm run lab -- tactics block man
  const only = DEFENCE_IDS.filter((d) => process.argv.includes(d));
  const defences = only.length ? only : DEFENCE_IDS;
  for (const attack of ATTACK_IDS)
    for (const defence of defences)
      for (let k = 0; k < n; k++) jobs.push({ seed: 500 + k, plans: k % 2 ? [{ defence }, { attack }] : [{ attack }, { defence }] });
  const rs = await runAll(jobs);
  const cell = (a: number, d: number) => {
    const mine = rs.slice((a * defences.length + d) * n, (a * defences.length + d + 1) * n);
    const sum = (f: (r: Report, me: number) => number) => mine.reduce((s, r, k) => s + f(r, k % 2), 0) / n;
    const f = sum((r, me) => r.goals[me]);
    const c = sum((r, me) => r.goals[1 - me]);
    const sd = Math.sqrt(sum((r, me) => (r.goals[me] - r.goals[1 - me] - (f - c)) ** 2) / n);
    return `${f - c >= 0 ? '+' : ''}${(f - c).toFixed(1)} (${f.toFixed(1)}-${c.toFixed(1)} ±${sd.toFixed(1)})`;
  };
  console.log('attack \\ defence'.padEnd(18) + defences.map((d) => d.padEnd(22)).join(''));
  ATTACK_IDS.forEach((a, i) => console.log(a.padEnd(18) + defences.map((_, d) => cell(i, d).padEnd(22)).join('')));
  console.log(`${n} matches a pair, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

/** Each extra, and some sets of them, against the same team without: computer teams, and with the scripted human on the side that has it. */
async function extras(n: number): Promise<void> {
  const t0 = Date.now();
  const only = EXTRA_IDS.filter((e) => process.argv.includes(e));
  const sets: Extra[][] = only.length
    ? [[], ...only.map((e) => [e])]
    : [[], ...EXTRA_IDS.map((e) => [e]), ['line', 'sweeper'], ['break', 'backs', 'swap'], [...EXTRA_IDS]];
  const jobs = sets.flatMap((x) => [
    ...Array.from({ length: n }, (_, k): Job => ({ seed: 900 + k, plans: k % 2 ? [{}, { extras: x }] : [{ extras: x }, {}] })),
    ...Array.from({ length: n }, (_, k): Job => ({ seed: 900 + k, human: true, plans: [{ extras: x }] })),
  ]);
  const rs = await runAll(jobs);
  sets.forEach((x, i) => {
    const cpu = rs.slice(2 * i * n, (2 * i + 1) * n).map((r, k) => [r.goals[k % 2], r.goals[1 - (k % 2)]]);
    const you = rs.slice((2 * i + 1) * n, (2 * i + 2) * n).map((r) => r.goals);
    const tell = (g: number[][]) => {
      const f = g.reduce((s, [a]) => s + a, 0) / n;
      const c = g.reduce((s, [, b]) => s + b, 0) / n;
      const se = Math.sqrt(g.reduce((s, [a, b]) => s + (a - b - (f - c)) ** 2, 0) / n / n);
      return `${f - c >= 0 ? '+' : ''}${(f - c).toFixed(2)} (${f.toFixed(1)}-${c.toFixed(1)}, give or take ${se.toFixed(2)})`;
    };
    console.log(
      `${(x.length === EXTRA_IDS.length ? 'all six' : x.join('+') || 'none').padEnd(20)} computers ${tell(cpu).padEnd(38)} with you ${tell(you)}`,
    );
  });
  console.log(`${n} matches each, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

/** How hard each club is: goals, and how often the scripted human wins. */
async function clubs(n: number): Promise<void> {
  const t0 = Date.now();
  const all = ([3, 2, 1] as const).flatMap((d) => CLUBS[d].map((c) => ({ d, c })));
  const rs = await runAll(
    all.flatMap(({ c }) =>
      Array.from({ length: n }, (_, k) => ({ seed: 300 + k, human: true, difficulty: c.difficulty, pace: c.pace, plays: c.tactics })),
    ),
  );
  all.forEach(({ d, c }, i) => {
    const mine = rs.slice(i * n, (i + 1) * n);
    const sum = (f: (r: Report) => number) => mine.reduce((s, r) => s + f(r), 0) / n;
    // Level at full time: penalties, a coin toss here.
    const won = sum((r) => (r.goals[0] > r.goals[1] ? 1 : r.goals[0] === r.goals[1] ? 0.5 : 0));
    console.log(
      `Div ${d}  ${c.name.padEnd(12)} ${sum((r) => r.goals[0]).toFixed(1)}-${sum((r) => r.goals[1]).toFixed(1)}  won ${(won * 100).toFixed(0)}%`,
    );
  });
  console.log(`${n} matches each, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

async function main(): Promise<void> {
  if (process.argv.includes('clubs')) return clubs(Number(process.argv.find((a) => /^\d+$/.test(a))) || 24);
  if (process.argv.includes('extras')) return extras(Number(process.argv.find((a) => /^\d+$/.test(a))) || 100);
  if (process.argv.includes('tactics')) return tactics(Number(process.argv.find((a) => /^\d+$/.test(a))) || 48);
  const t0 = Date.now();
  const n = Number(process.argv.find((a) => /^\d+$/.test(a))) || 40;
  const seeds = Array.from({ length: n }, (_, k) => 100 + k);
  const sets: [string, Omit<Job, 'seed'>][] = [
    ['cpu v cpu', {}],
    ...['easy', 'normal', 'hard'].map((d, k): [string, Omit<Job, 'seed'>] => [`human v ${d}`, { human: true, difficulty: k }]),
    // Two phones: each with a computer team round them.
    ['human v human', { human: true, two: true }],
  ];
  const rs = await runAll(sets.flatMap(([, j]) => seeds.map((seed) => ({ ...j, seed }))));
  sets.forEach(([name], k) => console.log(line(name, mean(rs.slice(k * n, (k + 1) * n)))));
  console.log(`${n} matches each, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
