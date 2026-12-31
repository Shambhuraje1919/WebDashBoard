// Spirit, the 3D assistant (public/avatar/vrm.html, a 12 MB model), in place of the voice orb.
// One copy for the whole app (SpiritHost): it floats over whichever orb is on screen (a "slot":
// the big orb on Record / onboarding / Settings, or the small voice button), so moving between
// pages never reloads her. Until she is ready the orb's glowing glob shows (the loading picture).
// Her body follows the voice state (greeting Namaste, Listening, Thinking, Talking); her lips follow
// the real loudness of the reply as it plays.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';
import { captionTalking } from '../utils/voice/caption';

type SpiritApi = { phrase?(text: string): void; play(n: string): void; talk(env: number[], step?: number): void; stopTalk(): void; mood(n: 'happy' | 'concerned' | null, secs?: number): void; look?(x: number, y: number, ms?: number): void };
type SpiritWin = Window & { spirit?: SpiritApi; performance: Performance };

const STEP = 0.05; // seconds per loudness value
const HAPPY = /ho gaya|ho gayi|likh (liya|diya)|save|khul gay|ban gay|jod diya|bhej diya|barabar|shabash|dhanyavaad|namaste/i;
const SAD = /nahi (mila|hai|ho)|sirf maalik|galat|kam hai|short|nahi kar|error|samajh nahi/i;

// Orbs on screen that she can sit in; the biggest visible one wins.
const slots = new Set<HTMLElement>();
let ready = false;
const readyFns = new Set<(r: boolean) => void>();

/** For an orb: put this ref on its round element; `ready` turns true once she is showing there. */
export function useSpiritSlot() {
  const [isReady, setReady] = useState(ready);
  useEffect(() => { readyFns.add(setReady); return () => { readyFns.delete(setReady); }; }, []);
  const el = useRef<HTMLElement | null>(null);
  const ref = useCallback((node: HTMLElement | null) => {
    if (el.current) slots.delete(el.current);
    el.current = node;
    if (node) slots.add(node);
  }, []);
  return { ref, ready: isReady };
}

function bestSlot() {
  let best: HTMLElement | null = null, area = 0;
  for (const s of slots) {
    if (!s.isConnected || !s.offsetParent || s.closest('[hidden]')) continue;
    const r = s.getBoundingClientRect(), a = r.width * r.height;
    if (r.width > 8 && a > area) { best = s; area = a; }
  }
  return best;
}

// Ember (the robot, whole body) is the assistant; ?avatar=vrm brings back the old VRM girl (bust shot).
const AVATAR = typeof location !== 'undefined' && new URLSearchParams(location.search).get('avatar') === 'vrm' ? 'vrm' : 'ember';

export function SpiritHost() {
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  // Load her after the page itself (she is big): after load, when the browser is idle.
  useEffect(() => {
    const url = AVATAR === 'vrm' ? '/avatar/vrm.html?shot=bust' : '/avatar/ember.html?embed=1';
    const go = () => {
      const idle = (window as unknown as { requestIdleCallback?: (f: () => void, o?: object) => number }).requestIdleCallback;
      if (idle) idle(() => setSrc(url), { timeout: 3000 }); else setTimeout(() => setSrc(url), 1200);
    };
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  }, []);

  // She is ready when her page title says so.
  useEffect(() => {
    if (!src) return;
    const id = setInterval(() => {
      const f = frame.current;
      if (f?.contentDocument?.title === 'ready' && (f.contentWindow as SpiritWin | null)?.spirit) {
        clearInterval(id); setIsReady(true); ready = true; readyFns.forEach(fn => fn(true));
      }
    }, 300);
    return () => clearInterval(id);
  }, [src]);

  // Follow the orb on screen every frame (it moves on scroll, drag, resize), clipped to its scroll area.
  useEffect(() => {
    let raf = 0;
    const follow = () => {
      raf = requestAnimationFrame(follow);
      const b = box.current; if (!b) return;
      const s = bestSlot();
      if (!s) { b.style.visibility = 'hidden'; return; }
      const r = s.getBoundingClientRect();
      const inset = Number(s.dataset.spiritInset ?? 0) * r.width;
      const x = r.left + inset, y = r.top + inset, w = r.width - inset * 2;
      b.style.visibility = 'visible';
      b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      const px = `${Math.round(w)}px`; // resize only on a real change: every resize clears and redraws her 3D canvas (flicker)
      if (b.style.width !== px) b.style.width = b.style.height = px;
      // inside the page's scroll area, hide the part that has scrolled under the top bar
      const area = s.closest('.content, .onboard')?.getBoundingClientRect();
      const top = area ? Math.max(0, area.top - y) : 0, bottom = area ? Math.max(0, y + w - area.bottom) : 0;
      b.style.clipPath = top || bottom ? `inset(${top}px 0 ${bottom}px 0 round 0)` : '';
    };
    raf = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Drive her from the voice.
  useEffect(() => {
    if (!isReady) return;
    const w = frame.current!.contentWindow as SpiritWin;
    const s = w.spirit!;
    // A tap anywhere on the page: she turns her head and eyes that way (left / right, up / down from her face).
    const tap = (e: PointerEvent) => {
      const r = box.current?.getBoundingClientRect(); if (!r || !s.look) return;
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.35; // about where her face is
      const dx = (e.clientX - cx) / (window.innerWidth * 0.5), dy = (cy - e.clientY) / (window.innerHeight * 0.5);
      if (Math.hypot(dx, dy) < 0.05) return;
      const k = 1 / Math.max(1, Math.abs(dx), Math.abs(dy)); // keep the direction, cap the turn
      s.look(dx * k, dy * k);
    };
    window.addEventListener('pointerdown', tap, { passive: true });
    let prev = useStore.getState().voice, lastLine = useStore.getState().lines.length;
    const unsub = useStore.subscribe(st => {
      // A new reply: her face matches it.
      if (st.lines.length !== lastLine) {
        lastLine = st.lines.length;
        const l = st.lines[st.lines.length - 1];
        if (l?.who === 'ai' && !l.partial) s.phrase?.(l.text);
        if (l?.who === 'ai' && !l.partial) s.mood(SAD.test(l.text) ? 'concerned' : HAPPY.test(l.text) ? 'happy' : null, 6);
      }
      const v = st.voice;
      if (v === prev) return;
      const was = prev; prev = v;
      if ((was === 'off' || was === 'connecting' || was === 'error') && (v === 'idle' || v === 'listening' || v === 'speaking')) s.play('Namaste'); // greeting
      else if (v === 'listening') s.play('Listening');
      else if (v === 'thinking') s.play('Thinking');
      else if (v === 'off') { s.stopTalk(); s.play('Idle'); }
    });

    // Talking: keep feeding her loudness a few steps ahead of where she is reading, so lips follow live
    // audio with ~0.1 s lag; when the reply stops, the feed stops and she settles back by herself.
    let env: number[] | null = null, t0 = 0, raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const v = useStore.getState().voice, now = performance.now();
      const live = v === 'speaking';
      const text = !live && captionTalking(now); // staff voice has no sound: lips follow the typing caption
      if (!live && !text) { env = null; return; }
      const lv = live ? Math.min(1, rt.level() * 3.2) : 0.25 + 0.4 * Math.abs(Math.sin(now / 110)) * (0.6 + 0.4 * Math.sin(now / 370));
      const at = w.performance.now();
      if (!env || (at - t0) / 1000 / STEP > env.length) { env = [lv, lv, lv]; t0 = at; s.talk(env, STEP); return; } // (re)start
      const i = Math.floor((at - t0) / 1000 / STEP);
      while (env.length < i + 3) env.push(lv);
    };
    raf = requestAnimationFrame(tick);
    return () => { unsub(); cancelAnimationFrame(raf); window.removeEventListener('pointerdown', tap); };
  }, [isReady]);

  return (
    <div ref={box} className={`spirit-host ${AVATAR}${isReady ? ' ready' : ''}`} aria-hidden="true">
      {src && <iframe ref={frame} src={src} title="Spirit" tabIndex={-1} loading="eager" />}
    </div>
  );
}
