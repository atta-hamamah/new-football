// Playing in a phone's browser: hides the address bar and the navigation bar, for more pitch.
// Browsers only allow it in answer to a tap, or (Android) to the phone being turned. iPhones don't
// allow it for web pages at all: there the game runs full screen from the Home Screen (see index.html).
// The phone apps are full screen already.

import { Capacitor } from '@capacitor/core';

const touch = () => matchMedia('(pointer: coarse)').matches;
const landscape = () => matchMedia('(orientation: landscape)').matches;

/** Goes full screen, held sideways, on phones and tablets. Does nothing where it isn't allowed. */
export async function goFullscreen(): Promise<void> {
  const el = document.documentElement;
  if (Capacitor.isNativePlatform() || !touch() || document.fullscreenElement || !el.requestFullscreen) return;
  try {
    await el.requestFullscreen({ navigationUI: 'hide' });
    // Keeps it sideways even with the phone's rotation lock on.
    await (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape');
  } catch {
    // Not now, or not on this browser: the game plays the same in the space there is.
  }
}

/** Turning the phone sideways goes full screen, and so does tapping the "turn your phone" page. */
export function fullscreenOnTurn(): void {
  const turned = () => {
    if (landscape()) void goFullscreen();
  };
  screen.orientation?.addEventListener('change', turned);
  window.addEventListener('orientationchange', turned);
  document.getElementById('rotate')?.addEventListener('click', () => void goFullscreen());
}
