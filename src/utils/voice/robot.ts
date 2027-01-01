// Robot voice: a clean "digital assistant" colour on her voice (no buzz, no metallic ring), set in Settings.
// 0 = Normal (untouched), 0.3 Light, 0.6 Medium, 1 Strong. It changes live while she talks.
// Bass cut + crisp presence + a soft synthetic double (a 20 ms copy with a slowly wavering delay, no feedback).
// It sits after the level meter, so lip sync and the ring follow her real voice, and inside the page's audio,
// so the phone's echo cancelling still knows what she said.

export const ROBOT_LEVELS: { id: number; label: string }[] = [
  { id: 0, label: 'Normal' }, { id: 0.3, label: 'Light' }, { id: 0.6, label: 'Medium' }, { id: 1, label: 'Strong' },
];

export interface RobotChain { input: AudioNode; set(m: number): void; stop(): void }

export function robotChain(ctx: AudioContext, out: AudioNode, m0 = 0): RobotChain {
  const input = ctx.createGain();
  const hp = ctx.createBiquadFilter(); hp.type = 'highpass';
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 300;
  const pres = ctx.createBiquadFilter(); pres.type = 'peaking'; pres.frequency.value = 3200; pres.Q.value = 0.8;
  const top = ctx.createBiquadFilter(); top.type = 'lowpass'; top.Q.value = 0.5;
  const comp = ctx.createDynamicsCompressor(); comp.knee.value = 12;
  input.connect(hp).connect(low).connect(pres).connect(top).connect(comp).connect(out);
  // the synthetic double
  const dl = ctx.createDelay(0.05); dl.delayTime.value = 0.02;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.7;
  const lfoAmt = ctx.createGain();
  const dbl = ctx.createGain();
  lfo.connect(lfoAmt).connect(dl.delayTime); lfo.start();
  top.connect(dl).connect(dbl).connect(comp);

  const set = (m: number, now = ctx.currentTime) => {
    const to = (p: AudioParam, v: number) => p.setTargetAtTime(v, now, 0.08); // smooth, no clicks mid-word
    m = Math.max(0, Math.min(1, m));
    to(hp.frequency, m ? 120 + 160 * m : 20);
    to(low.gain, m ? -2 - 4 * m : 0);
    to(pres.gain, m ? 2 + 4 * m : 0);
    to(top.frequency, m ? 11000 - 3500 * m : 20000);
    to(dbl.gain, m ? 0.25 + 0.4 * m : 0);
    to(lfoAmt.gain, m ? 0.0015 + 0.002 * m : 0);
    // Normal: the compressor does nothing (threshold 0 dB); robot levels even out her loudness a little
    to(comp.threshold, m ? -20 : 0);
    to(comp.ratio, m ? 3 + 3 * m : 1);
  };
  set(m0, 0);
  return { input, set, stop() { try { lfo.stop(); } catch { /* already stopped */ } } };
}
