import { useEffect, useRef } from 'react';
import { rt } from '../utils/realtime';
import { useStore, type VoiceState } from '../utils/store';

const LABEL: Record<VoiceState, string> = {
  off: 'Tap to talk', connecting: 'Connecting…', idle: 'Listening…', listening: 'Listening…',
  thinking: 'Thinking…', speaking: 'Speaking…', error: 'Tap to retry',
};

/** ChatGPT-style orb: canvas blob whose shape follows mic / AI loudness. GPU-cheap, no deps. */
export function Orb() {
  const voice = useStore(s => s.voice);
  const flash = useStore(s => s.flash);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ripple = useRef(0);

  useEffect(() => { ripple.current = 1; }, [flash]);

  useEffect(() => {
    const c = canvas.current!;
    const g = c.getContext('2d')!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const css = getComputedStyle(document.documentElement);
    const c1 = css.getPropertyValue('--brand-400').trim() || '#60a5fa';
    const c2 = css.getPropertyValue('--brand-700').trim() || '#1d4ed8';
    let raf = 0, t = 0, lvl = 0;

    const draw = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const size = c.clientWidth;
      if (!size) { raf = requestAnimationFrame(draw); return; } // hidden tab: wait until visible
      const px = Math.round(size * dpr);
      if (c.width !== px || c.height !== px) { c.width = px; c.height = px; } // keep the backing store square
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);

      const v = useStore.getState().voice;
      const target = v === 'off' || v === 'error' ? 0 : rt.level();
      lvl += (target - lvl) * 0.25;
      t += reduce ? 0 : v === 'thinking' ? 0.035 : 0.018;
      ripple.current *= 0.94;

      const cx = size / 2, R = size * 0.32 * (1 + lvl * 0.18 + ripple.current * 0.06);
      const wob = reduce ? 0 : 0.04 + lvl * 0.14;

      g.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        const n = Math.sin(a * 3 + t * 2) * 0.5 + Math.sin(a * 5 - t * 1.3) * 0.3 + Math.sin(a * 2 + t) * 0.2;
        const r = R * (1 + n * wob);
        const x = cx + Math.cos(a) * r, y = cx + Math.sin(a) * r;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      const grad = g.createRadialGradient(cx - R * 0.3, cx - R * 0.4, R * 0.1, cx, cx, R * 1.2);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, c1);
      grad.addColorStop(1, c2);
      g.fillStyle = grad;
      g.globalAlpha = v === 'off' || v === 'error' ? 0.45 : 1;
      g.shadowColor = c1;
      g.shadowBlur = 20 + lvl * 40;
      g.fill();
      g.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };

    const vis = () => { cancelAnimationFrame(raf); if (!document.hidden) raf = requestAnimationFrame(draw); };
    document.addEventListener('visibilitychange', vis);
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); document.removeEventListener('visibilitychange', vis); };
  }, []);

  const toggle = () => (rt.connected ? rt.stop() : rt.start());

  return (
    <div className="orb-wrap">
      <button className="orb-btn" onClick={toggle} aria-label={rt.connected ? 'Stop voice' : 'Start voice'} aria-pressed={rt.connected}>
        <canvas ref={canvas} className="orb" />
      </button>
      <div className={`orb-label is-${voice}`} aria-live="polite">{LABEL[voice]}</div>
    </div>
  );
}
