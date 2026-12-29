// "Voice typing" effect: after a voice tool changes the page, a cursor glides to each changed field
// and types its new value letter by letter. Purely visual: the real value is already in React state,
// and nothing waits for the animation (the AI reply is not delayed).

import { sfx } from './sfx';

type Field =HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Snap = { fields: Map<Field, string>; chips: Set<string>; screen: string };

const SEL = 'main input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=search]), main select, main textarea';
const CHIP = 'main .chip';
const CHAR_MS = 45, MAX_FIELD_MS = 900, MAX_FIELDS = 8;
const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function snapshot(screen: string): Snap {
  if (typeof document === 'undefined') return { fields: new Map(), chips: new Set(), screen };
  const fields = new Map<Field, string>();
  document.querySelectorAll<Field>(SEL).forEach(el => fields.set(el, el.value));
  const chips = new Set([...document.querySelectorAll(CHIP)].map(c => c.textContent ?? ''));
  return { fields, chips, screen };
}

let cursor: HTMLDivElement | null = null;
let run = 0; // a newer tool call cancels the running animation
let ctx: CanvasRenderingContext2D | null | undefined; // made on first use (keeps the module safe outside a browser)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function caret(): HTMLDivElement {
  if (!cursor) {
    cursor = document.createElement('div');
    cursor.className = 'vcursor';
    document.body.appendChild(cursor);
  }
  return cursor;
}
/** Put the cursor just after `text` inside the field. */
function place(el: Field, text: string) {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d');
  if (ctx) ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const w = el instanceof HTMLSelectElement ? 0 : Math.min(ctx?.measureText(text).width ?? 0, r.width - 16);
  const h = Math.min(r.height - 8, parseFloat(cs.fontSize) * 1.35);
  const c = caret();
  c.style.height = `${h}px`;
  c.style.transform = `translate(${r.left + parseFloat(cs.paddingLeft) + w}px, ${r.top + (r.height - h) / 2}px)`;
}

/** Call after React has rendered the tool's changes. */
export async function animate(before: Snap, screen: string) {
  if (typeof document === 'undefined' || reduced() || before.screen !== screen) return; // a page switch is not "typing"
  const me = ++run;
  const changed: Field[] = [];
  document.querySelectorAll<Field>(SEL).forEach(el => {
    if (!visible(el) || el.disabled) return;
    const old = before.fields.get(el) ?? '';
    if (el.value !== old && el.value !== '') changed.push(el);
  });
  // New product chips (Record page) get a typed-in reveal.
  document.querySelectorAll<HTMLElement>(CHIP).forEach(c => {
    if (!before.chips.has(c.textContent ?? '') && visible(c)) { c.classList.remove('vtype-chip'); void c.offsetWidth; c.classList.add('vtype-chip'); }
  });
  if (!changed.length || changed.length > MAX_FIELDS) return; // many at once = rows moved, not typed

  const c = caret();
  if (!c.classList.contains('on')) {
    // Appear at the first field, then glide between fields (no slide-in from the screen corner).
    c.style.transition = 'none';
    place(changed[0], '');
    void c.offsetWidth;
    c.style.transition = '';
  }
  c.classList.add('on');
  for (const el of changed.slice(0, MAX_FIELDS)) {
    if (me !== run) return;
    const final = el.value;
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.classList.add('vtyping');
    if (el instanceof HTMLSelectElement || el.type === 'date') {
      place(el, final);
      await sleep(350);
    } else {
      const step = Math.max(12, Math.min(CHAR_MS, MAX_FIELD_MS / final.length));
      for (let i = 1; i <= final.length; i++) {
        if (me !== run) { el.value = final; break; }
        el.value = final.slice(0, i); // visual only: React still holds `final`
        place(el, el.value);
        sfx.key();
        await sleep(step);
      }
      if (el.value !== final) el.value = final;
    }
    el.classList.remove('vtyping');
    await sleep(120);
  }
  if (me === run) c.classList.remove('on');
}
