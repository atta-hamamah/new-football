import { setLanguage, startLanguage } from './i18n';
import { Backdrop } from './match/backdrop';
import { showHome } from './match/home';
import { Stage } from './render/app';
import { sfx } from './ui/audio';
import { fullscreenOnTurn } from './ui/fullscreen';
import { save } from './ui/save';
import './ui/style.css';

const stage = new Stage();

async function boot(): Promise<void> {
  await Promise.all([stage.init(document.getElementById('stage')!), setLanguage(startLanguage(save.language))]);
  fullscreenOnTurn();
  stage.idle = () => stage.show(new Backdrop());
  sfx.setMuted(save.muted);
  stage.idle();
  showHome(stage);
}

void boot();

// Hook for automated tests and debugging.
declare global {
  interface Window {
    __game: unknown;
  }
}
window.__game = { stage };
