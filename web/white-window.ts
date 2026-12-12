// FC-21: the White window. A button opens a full-screen black page with a
// white rectangle in the middle, to photograph the calibration strip against
// (FC-20). The arrow keys or two sliders set the rectangle's width and height,
// a third slider its brightness; Esc closes it, and it reopens at the last
// values. The controls fade while the pointer and keys are still, so they add
// no light to the photo.

import { arrowKey, clampWhiteWindow, loadWhiteWindow, saveWhiteWindow, type WhiteWindow } from '../src/white-window.js';
import type { KeyValueStore } from '../src/tone-store.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function initWhiteWindow(store: KeyValueStore | null): void {
  const page = $('white-window');
  const rect = $('ww-rect');
  const sliders = { width: $<HTMLInputElement>('ww-width'), height: $<HTMLInputElement>('ww-height'), brightness: $<HTMLInputElement>('ww-brightness') };
  let state: WhiteWindow = loadWhiteWindow(store);
  let idle = 0;

  const show = () => {
    rect.style.width = `${state.width}vw`;
    rect.style.height = `${state.height}vh`;
    rect.style.background = `rgb(${state.brightness}%, ${state.brightness}%, ${state.brightness}%)`;
    sliders.width.value = String(state.width);
    sliders.height.value = String(state.height);
    sliders.brightness.value = String(state.brightness);
    $('ww-values').textContent = `${state.width}% × ${state.height}%, brightness ${state.brightness}%`;
  };
  const set = (next: WhiteWindow) => {
    state = clampWhiteWindow(next);
    saveWhiteWindow(store, state);
    show();
  };
  const wake = () => {
    page.classList.remove('idle');
    clearTimeout(idle);
    idle = window.setTimeout(() => page.classList.add('idle'), 2500);
  };
  const close = () => {
    if (page.hidden) return;
    page.hidden = true;
    clearTimeout(idle);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    $('white-window-open').focus();
  };
  const open = () => {
    state = loadWhiteWindow(store);
    show();
    page.hidden = false;
    page.focus();
    wake();
    // Full screen where the browser allows it; elsewhere the page still covers the whole window.
    if (typeof page.requestFullscreen === 'function') void page.requestFullscreen().catch(() => undefined);
  };

  $('white-window-open').addEventListener('click', open);
  $('ww-close').addEventListener('click', close);
  for (const key of ['width', 'height', 'brightness'] as const) {
    sliders[key].addEventListener('input', () => {
      set({ ...state, [key]: Number(sliders[key].value) });
      wake();
    });
  }
  page.addEventListener('pointermove', wake);
  document.addEventListener('keydown', (event) => {
    if (page.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    // Arrow keys on a focused slider move that slider; elsewhere they size the rectangle.
    if (event.target instanceof HTMLInputElement && event.target.type === 'range') {
      wake();
      return;
    }
    const next = arrowKey(state, event.key, event.shiftKey);
    if (next) {
      event.preventDefault();
      set(next);
    }
    wake();
  });
  // Esc in full screen leaves full screen first; the page closes with it.
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && !page.hidden) close();
  });
}
