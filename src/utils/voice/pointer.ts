// Voice pointer: an arrow that glides to what the assistant is about to use and "clicks" it,
// so the owner sees each action happen (like a person driving the screen).
import { sfx } from './sfx';

let el: HTMLDivElement | null = null;
let x = 0, y = 0, hideT = 0;
const still = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

function ensure() {
  if (el || typeof document === 'undefined') return el;
  el = document.createElement('div');
  el.className = 'vpointer';
  el.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M4 2.5 20 12l-6.6 1.6 3.9 7.1-3 1.6-3.9-7.2L5.6 20Z" fill="currentColor" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  document.body.appendChild(el);
  // Start from the orb (the voice "lives" there).
  const o = document.querySelector('.orb-btn, .vd-orb')?.getBoundingClientRect();
  x = o ? o.left + o.width / 2 : innerWidth - 80; y = o ? o.top + o.height / 2 : innerHeight - 120;
  el.style.transform = `translate(${x}px, ${y}px)`;
  return el;
}

const visible = (e: Element | null): e is HTMLElement => {
  if (!e) return false;
  const r = e.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(e).visibility !== 'hidden';
};

/**
 * First visible element for a selector, or the visible button whose text is `text`.
 * Menu items and tabs also carry their English name in data-label, so the pointer finds them
 * when the app shows Hindi or Marathi (the text then differs).
 */
export function find(sel: string, text?: string): HTMLElement | null {
  const all = [...document.querySelectorAll(sel)];
  const t = text?.toLowerCase();
  const hit = (e: Element) => !t || e.textContent?.trim().toLowerCase() === t || e.getAttribute('data-label')?.toLowerCase() === t;
  return (all.find(e => hit(e) && visible(e)) as HTMLElement) ?? null;
}

async function glide(nx: number, ny: number, ms = 420) {
  const p = ensure(); if (!p) return;
  clearTimeout(hideT);
  p.classList.add('on');
  p.style.transitionDuration = `${ms}ms`;
  x = nx; y = ny;
  p.style.transform = `translate(${x}px, ${y}px)`;
  await wait(ms);
}

function ripple() {
  const r = document.createElement('div');
  r.className = 'vclick';
  r.style.left = `${x}px`; r.style.top = `${y}px`;
  document.body.appendChild(r);
  setTimeout(() => r.remove(), 600);
  el?.classList.add('press'); setTimeout(() => el?.classList.remove('press'), 160);
  sfx.tap();
}

const later = () => { clearTimeout(hideT); hideT = window.setTimeout(() => el?.classList.remove('on'), 2200); };

/** Glide to an element (or point) and click it. Resolves once the click shows, so the action follows. */
export async function pointAt(target: HTMLElement | null | { x: number; y: number }, click = true) {
  if (!target || still() || typeof document === 'undefined') return;
  let tx: number, ty: number;
  if ('getBoundingClientRect' in target) {
    const r = target.getBoundingClientRect();
    tx = r.left + Math.min(r.width / 2, 40); ty = r.top + r.height / 2;
  } else ({ x: tx, y: ty } = target);
  await glide(tx, ty);
  if (click) { ripple(); await wait(140); }
  later();
}

/** Move onto a scroll area and drag down/up with it while it scrolls. */
export async function pointScroll(area: HTMLElement, dir: 1 | -1, run: () => void) {
  if (still()) { run(); return; }
  const r = area.getBoundingClientRect();
  const cx = Math.min(r.right - 60, r.left + r.width * 0.75), cy = Math.max(r.top + 80, Math.min(r.bottom - 80, r.top + r.height / 2));
  await glide(cx, cy);
  el?.classList.add('scrolling');
  run();
  await glide(cx, cy + dir * 70, 380);
  await glide(cx, cy, 240);
  el?.classList.remove('scrolling');
  later();
}
