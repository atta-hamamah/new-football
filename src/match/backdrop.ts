// What plays behind the menus: a real match, computer against computer, new teams and tactics every time.

import type { Scene } from '../render/app';
import { MatchScene } from '../render/matchScene';
import { KITS } from './kits';
import { SimRunner } from './session';
import { MatchSim } from './sim';
import { NO_INPUT } from './types';

export class Backdrop implements Scene {
  private readonly scene = new MatchScene(0, KITS);
  private readonly runner = new SimRunner(
    () => new MatchSim({ duration: 180, difficulty: 2, fouls: false, seed: (Math.random() * 2 ** 32) >>> 0 }),
  );
  private readonly none = new Map([[-1, NO_INPUT]]);

  constructor() {
    this.scene.spectator = true;
  }

  get root() {
    return this.scene.root;
  }

  update(dt: number): void {
    for (const e of this.runner.advance(dt, () => this.none)) {
      if (e.type === 'goal') this.scene.scorer = this.runner.sim.lastGoal?.by ?? -1;
      else if (e.type === 'pass') this.scene.spin(e.from);
      else if (e.type === 'tie') this.scene.tie(e.loop, e.men);
      else if (e.type === 'call' && e.kind === 'hop') this.scene.hop(e.by);
    }
    if (this.runner.sim.state === 'ended' || this.runner.sim.state === 'shootout') this.runner.reset();
    this.scene.view = this.runner.view();
    this.scene.update(dt);
  }

  destroy(): void {
    this.scene.destroy();
  }
}
