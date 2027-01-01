import { useEffect, useRef, useState } from 'react';
import { Hand } from 'lucide-react';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';
import { FreqRing } from './FreqRing';
import { useSpiritSlot } from './Spirit';

const LABEL: Record<string, string> = {
  connecting: 'Connecting…', idle: 'Boliye…', listening: 'Sun raha hoon', thinking: 'Soch raha hoon', speaking: 'Bol raha hoon',
};
const R = 60; // half of the avatar button size
const M = 52; // keep the frequency ring on screen
type Pos = { x: number; y: number }; // orb centre, in viewport px

const loadPos = (): Pos | null => { try { return JSON.parse(localStorage.getItem('vd-pos') || 'null'); } catch { return null; } };
const MINI = 32, MM = 14; // small size: when every spot on the page has writing under her
const clamp = (p: Pos, r = R, m = M): Pos => ({
  x: Math.min(Math.max(p.x, r + m), window.innerWidth - r - m),
  y: Math.min(Math.max(p.y, r + 60 + m), window.innerHeight - r - m),
});

/** Voice on every page: the assistant can move between Record, PO, Schemes and Catalog while you talk. Drag the glob to move it. */
/**
 * `docked`: a fixed spot at the bottom-left, where he peeks over his name chip (like a Bitmoji over a name tag).
 * He is not dragged and does not hop around the page there; the page keeps that corner clear instead.
 */
export function VoiceDock({ hidden = false, docked = false }: { hidden?: boolean; docked?: boolean }) {
  const voice = useStore(s => s.voice);
  const last = useStore(s => s.lines[s.lines.length - 1]);
  const on = voice !== 'off' && voice !== 'error';
  const [pos, setPos] = useState<Pos | null>(loadPos);
  const [dragging, setDragging] = useState(false);
  const [mini, setMini] = useState(false);
  // Docked: he slides left / right along the bottom only; his spot (left edge, px) is kept.
  const [dockX, setDockX] = useState<number | null>(() => { const v = Number(localStorage.getItem('vd-dock-x')); return Number.isFinite(v) && v > 0 ? v : null; });
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  const [, force] = useState(0);
  const spirit = useSpiritSlot(); // the 3D avatar sits in this button
  useEffect(() => { const f = () => force(n => n + 1); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  // Docked: fade out while any part of the page scrolls, so he never sits on the numbers; back ~0.5s after it stops.
  useEffect(() => {
    if (!docked) return;
    const root = document.documentElement; let t = 0;
    const f = () => { root.classList.add('dock-scrolling'); clearTimeout(t); t = window.setTimeout(() => root.classList.remove('dock-scrolling'), 500); };
    document.addEventListener('scroll', f, { capture: true, passive: true });
    return () => { document.removeEventListener('scroll', f, { capture: true }); clearTimeout(t); root.classList.remove('dock-scrolling'); };
  }, [docked]);

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { sx: e.clientX, sy: e.clientY, ox: r.left + r.width / 2, oy: r.top + r.height / 2, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true; setDragging(true); setMini(false);
    if (docked) { const w = document.querySelector('.voice-dock.docked')?.getBoundingClientRect().width ?? 120; setDockX(Math.max(6, Math.min(window.innerWidth - w - 6, d.ox - w / 2 + dx))); return; }
    setPos(clamp({ x: d.ox + dx, y: d.oy + dy }));
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (d?.moved) { justDragged.current = true; setTimeout(() => { justDragged.current = false; }, 0); setDragging(false);
      if (docked) setDockX(x => { if (x != null) localStorage.setItem('vd-dock-x', String(Math.round(x))); return x; });
      else setPos(p => { if (p) localStorage.setItem('vd-pos', JSON.stringify(p)); return p; }); }
  };
  const click = () => {
    if (justDragged.current) return;
    on ? rt.stop() : rt.start();
  };

  // A page asks her to step aside ("spirit-avoid" with a screen box): if she covers it, hop to a free corner.
  const [hop, setHop] = useState(0);
  useEffect(() => {
    const away = (e: Event) => {
      if (docked) return;
      type Box = { top: number; bottom: number; left: number; right: number };
      const d = (e as CustomEvent<Box & { boxes?: Box[] }>).detail;
      const me = document.querySelector('.vd-orb')?.getBoundingClientRect();
      if (!d || !me) return;
      const keep: Box[] = d.boxes ?? [d]; // areas to keep clear (e.g. the tapped line, and the details it opened)
      const over = (b: Box, x: number, y: number, r = R) => Math.max(0, Math.min(x + r, b.right) - Math.max(x - r, b.left)) * Math.max(0, Math.min(y + r, b.bottom) - Math.max(y - r, b.top));
      const hides = (x: number, y: number, r = R) => keep.reduce((t, b) => t + over(b, x, y, r), 0);
      const mr = me.width / 2;
      if (!hides(me.left + mr, me.top + mr, mr)) return; // not in the way: she stays
      // Everything written on the page counts too (less than the part just opened), so she lands on blank paper.
      const ink = [...document.querySelectorAll<HTMLElement>('.content :is(h1, h2, button, input, a, .lnk, .amt, .p, .r, .m, .ttl, .t2 > *, .gd > *, .gn > *, .gx-r > span, .gx-dr > span, .gx-tabs button)')]
        .map(e => e.getBoundingClientRect()).filter(r => r.width && r.height && r.bottom > 0 && r.top < window.innerHeight);
      const pick = (r: number, m: number) => {
        const W = window.innerWidth, H = window.innerHeight, spots: Pos[] = [];
        for (let y = H - r - m; y >= r + 60 + m; y -= 40) spots.push({ x: W - r - m, y }, { x: r + m, y });
        const cost = (s: Pos) => ({ hide: hides(s.x, s.y, r), ink: ink.reduce((t, b) => t + over(b, s.x, s.y, r), 0), far: Math.hypot(s.x - me.left - mr, s.y - me.top - mr) });
        return spots.map(s => clamp(s, r, m)).map(s => ({ s, c: cost(s) })).sort((p, q) => (p.c.hide * 8 + p.c.ink + p.c.far) - (q.c.hide * 8 + q.c.ink + q.c.far))[0];
      };
      // Full size if some spot leaves the writing clear, otherwise a small bubble in the best corner.
      const big = pick(R, M);
      const small = big.c.hide + big.c.ink > (2 * R) ** 2 * 0.06;
      const best = small ? pick(MINI, MM).s : big.s;
      setMini(small); setPos(best); setHop(h => h + 1);
    };
    window.addEventListener('spirit-avoid', away);
    return () => window.removeEventListener('spirit-avoid', away);
  }, [docked]);

  const rr = mini ? MINI : R;
  const p = pos && clamp(pos, rr, mini ? MM : M);
  const left = p ? p.x < window.innerWidth / 2 : false;
  const style: React.CSSProperties | undefined = p && !docked ? {
    bottom: window.innerHeight - p.y - rr, top: 'auto',
    ...(left ? { left: p.x - rr, right: 'auto' } : { right: window.innerWidth - p.x - rr, left: 'auto' }),
  } : docked && dockX != null ? { ['--dock-x' as string]: `${Math.min(dockX, window.innerWidth - 126)}px` } : undefined;

  return (
    <div key={hop} className={`voice-dock ${on ? 'on' : ''} v-${voice} ${left || docked ? 'left' : ''}${docked ? ' docked' : ''} ${dragging ? 'dragging' : ''}${hop ? ' hop' : ''}${mini && !docked ? ' mini' : ''}`} style={style} role="region" aria-label="Voice assistant" hidden={hidden}>
      {on && <span className="vd-text"><b>{LABEL[voice] ?? ''}</b>{last && <span className="small muted">{last.who === 'ai' ? '' : 'You: '}{last.text}</span>}</span>}
      {voice === 'speaking' && <button className="vd-btn vd-hush" onClick={() => rt.interrupt()} aria-label="Stop talking" title="Ruko"><Hand size={18} /></button>}
      <button ref={spirit.ref} className={`vd-btn vd-orb spirit${spirit.ready ? ' ready' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onClick={click} aria-label={on ? 'Stop voice' : 'Start voice'} title={on ? 'Stop (drag to move)' : 'Talk (drag to move)'}>
        <FreqRing /><span className="vd-glob" aria-hidden /><span className="vd-glob g2" aria-hidden />
        {/* Name chip in front of his lower body, so he peeks over it (like a Bitmoji over a name tag). */}
        <span className={`spirit-chip${on ? ' on' : ''}`} aria-hidden>{on ? (LABEL[voice] ?? 'Ember') : 'Ember'}</span>
      </button>
    </div>
  );
}
