import { useEffect, useRef } from 'react';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';
import { captionTalking } from '../utils/voice/caption';

/**
 * Radial frequency bars + ripples around a glob. Live audio when talking, a soft idle wave otherwise.
 * Fills its parent; also writes the smoothed loudness to the parent's --lvl so the glob can breathe with it.
 */
export function FreqRing({ bars = 32, className = 'vd-ring' }: { bars?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const g = cv.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const N = bars, vals = new Array(N).fill(0);
    let ripples: { r: number; a: number }[] = [], lastRipple = 0, raf = 0, lvlS = 0, hov = 0;
    const draw = (t: number) => {
      const size = cv.clientWidth;
      if (!size || document.hidden) { raf = requestAnimationFrame(draw); return; }
      const dpr = Math.min(2, window.devicePixelRatio || 1), px = Math.round(size * dpr);
      if (cv.width !== px || cv.height !== px) { cv.width = cv.height = px; }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const s = useStore.getState(), v = s.voice;
      const live = v === 'listening' || v === 'speaking';
      // Staff text voice has no sound: while her caption types, fake a talking wave.
      const talk = !live && captionTalking(t);
      const bands = live ? rt.bands(N) : talk ? vals.map((_, i) => Math.max(0, 0.35 + 0.3 * Math.sin(t / 90 + i * 1.3) * Math.sin(t / 230 + i * 0.4) + 0.15 * Math.sin(t / 55 + i * 2.1))) : null;
      // Hover (mouse over the orb): bars rise as if it is ready to listen.
      const hover = !live && !!cv.parentElement?.closest('.orb-btn:hover, .vd-orb:hover');
      hov += ((hover ? 1 : 0) - hov) * 0.12;
      for (let i = 0; i < N; i++) {
        const idle = hov * (0.16 + 0.1 * Math.sin(t / 260 + i * 0.6)) + (v === 'thinking' || s.activity ? 0.18 + 0.16 * Math.sin(t / 140 + i * 0.9) : 0.07 + 0.05 * Math.sin(t / 600 + i * 0.7));
        const target = bands ? Math.max(idle * 0.6, bands[i] ** 1.4) : idle;
        vals[i] += (target - vals[i]) * (target > vals[i] ? 0.5 : 0.12);
      }
      const lvl = live ? rt.level() : talk ? 0.3 + 0.12 * Math.sin(t / 120) : 0;
      lvlS += (lvl - lvlS) * (lvl > lvlS ? 0.35 : 0.1);
      cv.parentElement?.style.setProperty('--lvl', lvlS.toFixed(3));
      g.clearRect(0, 0, size, size);
      const c = size / 2, R0 = size * 0.214, k = size / 168, rot = t / 9000;
      if (lvl > 0.25 && t - lastRipple > 380) { ripples.push({ r: R0, a: 0.5 }); lastRipple = t; }
      ripples = ripples.filter(rp => (rp.r += 0.9 * k, rp.a -= 0.009) > 0 && rp.r < c);
      for (const rp of ripples) { g.beginPath(); g.arc(c, c, rp.r, 0, 7); g.strokeStyle = `rgba(${document.documentElement.dataset.theme !== 'dark' ? '14,165,233' : '103,232,249'},${rp.a})`; g.lineWidth = 1.5 * Math.sqrt(k); g.stroke(); }
      const light = document.documentElement.dataset.theme !== 'dark';
      g.lineCap = 'round'; g.lineWidth = 2.6 * Math.sqrt(k);
      for (let j = 0; j < N * 2; j++) {
        const i = j < N ? j : 2 * N - 1 - j, val = vals[i];
        const ang = rot + (j / (N * 2)) * Math.PI * 2 - Math.PI / 2;
        const len = (3 + val * 40) * k, cs = Math.cos(ang), sn = Math.sin(ang);
        g.strokeStyle = `hsla(${175 + (i / N) * 135}, ${light ? '85%, 52%' : '90%, 70%'}, ${0.45 + val * 0.55})`;
        g.beginPath(); g.moveTo(c + cs * R0, c + sn * R0); g.lineTo(c + cs * (R0 + len), c + sn * (R0 + len)); g.stroke();
      }
      if (!still) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [bars]);
  return <canvas ref={ref} className={className} aria-hidden />;
}

