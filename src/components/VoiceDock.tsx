import { useEffect, useRef, useState } from 'react';
import { Hand, Mic, Square } from 'lucide-react';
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
const clamp = (p: Pos): Pos => ({
  x: Math.min(Math.max(p.x, R + M), window.innerWidth - R - M),
  y: Math.min(Math.max(p.y, R + 60 + M), window.innerHeight - R - M),
});

/** Voice on every page: the assistant can move between Record, PO, Schemes and Catalog while you talk. Drag the glob to move it. */
export function VoiceDock({ hidden = false }: { hidden?: boolean }) {
  const voice = useStore(s => s.voice);
  const last = useStore(s => s.lines[s.lines.length - 1]);
  const on = voice !== 'off' && voice !== 'error';
  const [pos, setPos] = useState<Pos | null>(loadPos);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  const [, force] = useState(0);
  const spirit = useSpiritSlot(); // the 3D avatar sits in this button
  useEffect(() => { const f = () => force(n => n + 1); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { sx: e.clientX, sy: e.clientY, ox: r.left + r.width / 2, oy: r.top + r.height / 2, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true; setDragging(true);
    setPos(clamp({ x: d.ox + dx, y: d.oy + dy }));
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (d?.moved) { justDragged.current = true; setTimeout(() => { justDragged.current = false; }, 0); setDragging(false); setPos(p => { if (p) localStorage.setItem('vd-pos', JSON.stringify(p)); return p; }); }
  };
  const click = () => {
    if (justDragged.current) return;
    on ? rt.stop() : rt.start();
  };

  const p = pos && clamp(pos);
  const left = p ? p.x < window.innerWidth / 2 : false;
  const style: React.CSSProperties | undefined = p ? {
    bottom: window.innerHeight - p.y - R, top: 'auto',
    ...(left ? { left: p.x - R, right: 'auto' } : { right: window.innerWidth - p.x - R, left: 'auto' }),
  } : undefined;

  return (
    <div className={`voice-dock ${on ? 'on' : ''} v-${voice} ${left ? 'left' : ''} ${dragging ? 'dragging' : ''}`} style={style} role="region" aria-label="Voice assistant" hidden={hidden}>
      {on && <span className="vd-text"><b>{LABEL[voice] ?? ''}</b>{last && <span className="small muted">{last.who === 'ai' ? '' : 'You: '}{last.text}</span>}</span>}
      {voice === 'speaking' && <button className="vd-btn vd-hush" onClick={() => rt.interrupt()} aria-label="Stop talking" title="Ruko"><Hand size={18} /></button>}
      <button ref={spirit.ref} className={`vd-btn vd-orb spirit${spirit.ready ? ' ready' : ''}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onClick={click} aria-label={on ? 'Stop voice' : 'Start voice'} title={on ? 'Stop (drag to move)' : 'Talk (drag to move)'}>
        <FreqRing /><span className="vd-glob" aria-hidden /><span className="vd-glob g2" aria-hidden />
        <span className="spirit-badge">{on ? <Square size={12} fill="currentColor" /> : <Mic size={16} strokeWidth={2.4} />}</span>
      </button>
    </div>
  );
}
