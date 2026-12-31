// Soft interface sounds, made with Web Audio (no files to download). Quiet on purpose, so the mic
// barely hears them; the owner can turn them off (saved in localStorage).
import { useStore, type VoiceState } from '../store';

let ac: AudioContext | null = null;
let out: GainNode | null = null;
export const sfxOn = () => typeof localStorage !== 'undefined' && typeof AudioContext !== 'undefined' && localStorage.getItem('sfx') !== 'off';
export const setSfx = (on: boolean) => localStorage.setItem('sfx', on ? 'on' : 'off');

function ctx() {
  if (!ac) {
    ac = new AudioContext();
    out = ac.createGain();
    out.gain.value = 0.9;
    out.connect(ac.destination);
  }
  if (ac.state === 'suspended') void ac.resume();
  return ac;
}

/** A bell-like note: quick attack, smooth decay, a faint octave on top for warmth. */
function note(freq: number, at: number, dur: number, vol = 0.05, type: OscillatorType = 'sine') {
  const c = ctx(), t = c.currentTime + at;
  for (const [mul, v] of [[1, vol], [2, vol * 0.18]] as const) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq * mul, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out!);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
}

let noiseBuf: AudioBuffer | null = null;
/** A tiny filtered click, like a soft key press. */
function click(vol = 0.03) {
  const c = ctx(), t = c.currentTime;
  if (!noiseBuf) {
    noiseBuf = c.createBuffer(1, Math.round(c.sampleRate * 0.03), c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
  }
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = noiseBuf;
  f.type = 'bandpass';
  f.frequency.value = 2400 + Math.random() * 1600;
  f.Q.value = 1.2;
  g.gain.value = vol * (0.7 + Math.random() * 0.6);
  s.playbackRate.value = 0.9 + Math.random() * 0.25;
  s.connect(f).connect(g).connect(out!);
  s.start(t);
}

let paperBuf: AudioBuffer | null = null;
/** One paper page turning: a soft swoosh (filter sweeps up as the page lifts), then a light flap as it lands. */
function swoosh(at: number, dur: number, vol: number) {
  const c = ctx(), t = c.currentTime + at;
  if (!paperBuf) {
    paperBuf = c.createBuffer(1, Math.round(c.sampleRate * 0.8), c.sampleRate);
    const d = paperBuf.getChannelData(0);
    let b = 0; // a little brown-ish noise: papery, not hissy
    for (let i = 0; i < d.length; i++) { b = 0.86 * b + 0.14 * (Math.random() * 2 - 1); d[i] = b * 2.2 + (Math.random() * 2 - 1) * 0.25; }
  }
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = paperBuf;
  s.playbackRate.value = 0.85 + Math.random() * 0.3;
  f.type = 'bandpass'; f.Q.value = 0.7;
  f.frequency.setValueAtTime(700, t);
  f.frequency.exponentialRampToValueAtTime(3200, t + dur * 0.55);
  f.frequency.exponentialRampToValueAtTime(1400, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(out!);
  s.start(t, Math.random() * 0.2, dur + 0.05);
  // the flap as the page lands
  const s2 = c.createBufferSource(), f2 = c.createBiquadFilter(), g2 = c.createGain(), t2 = t + dur * 0.9;
  s2.buffer = paperBuf; f2.type = 'lowpass'; f2.frequency.value = 900;
  g2.gain.setValueAtTime(vol * 0.9, t2); g2.gain.exponentialRampToValueAtTime(0.0001, t2 + 0.07);
  s2.connect(f2).connect(g2).connect(out!);
  s2.start(t2, 0.3, 0.09);
}

let lastKey = 0;
const play = (fn: () => void) => { if (sfxOn()) try { fn(); } catch { /* audio blocked until a tap */ } };

export const sfx = {
  start: () => play(() => { note(587, 0, 0.22, 0.045); note(880, 0.09, 0.32, 0.04); }),      // rising: "I'm on"
  stop: () => play(() => { note(784, 0, 0.18, 0.035); note(523, 0.08, 0.28, 0.03); }),       // falling: "bye"
  heard: () => play(() => note(1175, 0, 0.09, 0.022)),                                       // owner finished talking
  done: () => play(() => { note(1047, 0, 0.14, 0.03); note(1568, 0.06, 0.22, 0.022); }),     // something was filled / saved
  error: () => play(() => note(294, 0, 0.3, 0.04, 'triangle')),
  // Register pages: one turn, or many riffling fast (n pages over `ms`).
  flip: (n = 1, ms = 650) => play(() => {
    if (n <= 1) return swoosh(0.08, 0.72, 0.22);
    const gap = Math.max(0.035, (ms / 1000 - 0.3) / n);
    for (let i = 0; i < n; i++) swoosh(i * gap, 0.16 + Math.random() * 0.06, 0.13 + Math.random() * 0.05);
    swoosh(n * gap, 0.38, 0.2); // the last page settles
  }),
  shutter: () => play(() => { click(0.12); setTimeout(() => { try { click(0.09); } catch { /* */ } }, 80); }), // camera
  // Typing: one soft key tap per letter (loud enough to hear, still well under her voice).
  key: () => play(() => { const n = performance.now(); if (n - lastKey > 38) { lastKey = n; click(0.07); } }),
  // Voice cursor clicking a button: a mouse click, press then release.
  tap: () => play(() => { click(0.13); setTimeout(() => { try { click(0.07); } catch { /* */ } }, 55); }),
};

/** Sounds that follow the voice state; call once at app start. */
export function startSfx() {
  let prev: VoiceState = useStore.getState().voice;
  return useStore.subscribe(s => {
    const v = s.voice;
    if (v === prev) return;
    if ((prev === 'connecting') && v === 'idle') sfx.start();
    else if (v === 'off' && prev !== 'error' && prev !== 'connecting') sfx.stop();
    else if (prev === 'listening' && v === 'thinking') sfx.heard();
    else if (v === 'error') sfx.error();
    prev = v;
  });
}
