// Copied from the mobile app (freedive-mobile): staff logins on the website use this cheap text voice.
// Mobile voice: the phone records one sentence at a time; Gemini (via our server) hears it, says what it heard
// (tool "heard", shown as the owner's caption) and calls the same tools as Live voice. No audio out: replies are text.
// Typed notes (greeting, doc uploads) go in as text.
import { voiceMode } from './mode';
import { currentQuestion } from '../onboard';
import { api } from '../api';
import { greetingNote } from '../alerts';
import { useStore } from '../store';
import { runTool, newTurn, inOrder } from './tools';
import { MicRecorder } from './mic';
import { freq, rms } from './types';
import type { Driver } from './types';
import { vlog, vlogFlush, vlogStart } from './log';

type Part = Record<string, any>;
type Content = { role: 'user' | 'model'; parts: Part[] };
const MAX_ROUNDS = 5;

export class TextVoice implements Driver {
  onDrop: ((msg: string) => void) | null = null;
  resumeNote?: string;
  private mic = new MicRecorder();
  private fbuf = new Uint8Array(256);
  private contents: Content[] = [];
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private heardAt = 0;

  constructor(private onSave: () => (() => Promise<string>) | null, private onFatal: (msg: string) => void) {}

  async connect() {
    vlogStart('text', 'gemini-audio');
    const st = useStore.getState();
    let failed = '';
    await this.mic.start({
      speaking: () => { if (!this.closed) { showYou('…', true); if (useStore.getState().voice !== 'thinking') useStore.getState().setVoice('listening'); } },
      ended: () => { if (!this.closed) { showYou('✓ sun liya…', true); useStore.getState().setVoice('thinking'); } },
      clip: (b64, mime, ms) => this.heardAudio(b64, mime, ms),
      error: msg => { failed = msg; },
    });
    if (failed) { vlog('error', { msg: failed }); throw new Error(failed); }
    st.setVoice('idle');
    const first = this.resumeNote ? Promise.resolve(this.resumeNote)
      : voiceMode.onboard ? Promise.resolve(`Say exactly: "${currentQuestion()}"`) : greetingNote();
    first.then(t => this.note(t, true));
  }

  stop() {
    if (!this.closed) { vlog('stop'); vlogFlush(); }
    this.closed = true;
    this.mic.stop();
    dropPartial();
  }

  /** The orb follows the mic; while she works, a gentle pulse. */
  level() {
    if (useStore.getState().voice === 'thinking') return 0.12 + 0.06 * Math.sin(performance.now() / 333);
    return rms(this.mic.analyser(), this.fbuf);
  }
  bands(n: number) { return freq(this.mic.analyser(), n); }

  /** Nothing is playing, so there is nothing to cut off. */
  interrupt() {}

  note(text: string, respond: boolean) {
    if (!respond) { this.contents.push({ role: 'user', parts: [{ text }] }); return; }
    // 'Say exactly: "…"' (greeting, app notes): the line is known, show it without asking the model.
    const exact = /^Say exactly: "([^"]+)"(?: Nothing else\.?)?$/.exec(text.trim());
    if (exact) {
      this.queue = this.queue.then(() => {
        this.contents.push({ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: exact[1] }] });
        useStore.getState().addLine({ who: 'ai', text: exact[1] }); vlog('ai', { text: exact[1], from: 'note' });
      });
      return;
    }
    this.enqueue([{ text }]);
  }

  /** One spoken sentence. Gemini hears it; its "heard" call becomes the caption and replaces the audio in history. */
  private heardAudio(b64: string, mime: string, ms: number) {
    if (this.closed) return;
    vlog('you', { audio_ms: ms, kb: Math.round(b64.length * 0.75 / 1024), mime });
    this.heardAt = performance.now();
    this.enqueue([{ inlineData: { mimeType: mime, data: b64 } }]);
  }

  /** One turn at a time: a sentence said while she is still working waits its turn. */
  private enqueue(parts: Part[]) {
    this.queue = this.queue.then(() => this.turn(parts)).catch(e => {
      vlog('error', { msg: (e as Error).message });
      useStore.getState().addLine({ who: 'ai', text: 'Network mein dikkat hai, phir se boliye.' });
      useStore.getState().setVoice('idle');
    });
  }

  private async turn(parts: Part[]) {
    newTurn(); // each clip is a new request from the owner
    if (this.closed) return;
    const st = useStore.getState();
    this.contents.push({ role: 'user', parts });
    st.setVoice('thinking');
    const shown: string[] = []; // her lines already on screen this turn
    for (let round = 0; round < MAX_ROUNDS && !this.closed; round++) {
      const t0 = performance.now();
      const { parts: out, ms, usage } = await api.voiceTurn(this.trimmed());
      vlog('llm', { ms, total: Math.round(performance.now() - t0), parts: out.length, ...(usage ? { tok: usage, usd: cost(usage) } : {}) });
      if (this.closed) return;
      const model = out.length ? out : [{ text: '' }];
      this.contents.push({ role: 'model', parts: model });
      const all = model.filter(p => p.functionCall);
      // "heard": what the owner said (from audio). Caption it and keep text, not audio, in the history.
      const heard = all.filter(c => c.functionCall.name === 'heard');
      for (const h of heard) this.caption(String(h.functionCall.args?.text ?? '').trim());
      const calls = all.filter(c => c.functionCall.name !== 'heard');
      const heardOk = heard.map(h => ({ functionResponse: { ...(h.functionCall.id ? { id: h.functionCall.id } : {}), name: 'heard', response: { ok: true } } }));
      if (heard.length && !calls.length && !model.some(p => p.text?.trim())) {
        // Only the words came back. Noise: stop here. Speech: one more round for the answer.
        if (heard.every(h => !String(h.functionCall.args?.text ?? '').trim())) { this.contents.pop(); this.contents.pop(); vlog('noise'); break; }
        this.contents.push({ role: 'user', parts: heardOk });
        continue;
      }
      if (!calls.length) {
        // Tool answers are already on screen; add her words only if they say something new.
        const text = model.map(p => p.text ?? '').join('').trim();
        if (text && !shown.some(x => same(x, text))) { st.addLine({ who: 'ai', text }); vlog('ai', { text, ms: this.latency() }); }
        break;
      }
      const responses: Part[] = [...heardOk], says: string[] = [];
      for (const c of inOrder(calls, x => ({ name: x.functionCall.name, args: x.functionCall.args }))) {
        const { name = '', args = {}, id } = c.functionCall;
        const response = await runTool(name, args, this.onSave());
        if (response.say) says.push(response.say);
        vlog('tool', { name, args: (args as any)?.fields ?? args, say: response.say, missing: response.missing, error: response.error });
        responses.push({ functionResponse: { ...(id ? { id } : {}), name, response } });
      }
      this.contents.push({ role: 'user', parts: responses });
      // Show the tool's own answer now (it is what she would say), ~1.5-4 s sooner than another model round.
      const fresh = says.join(' ');
      if (fresh) { st.addLine({ who: 'ai', text: fresh }); vlog('ai', { text: fresh, ms: this.latency(), from: 'tool' }); shown.push(fresh); }
      // Every tool gave a line (answer, question back like "Kaunsa size?", or "not found"): that line is the reply,
      // another model round would only repeat it. Only a real error (or a tool with nothing to say) goes back to the model.
      const done = says.length === calls.length && responses.slice(heardOk.length).every(r => !r.functionResponse.response?.error);
      if (done) { this.contents.push({ role: 'model', parts: [{ text: fresh }] }); break; }
    }
    dropPartial();
    if (!this.closed) useStore.getState().setVoice('idle');
  }

  /** The owner's words (from Gemini's "heard"): on screen, in the log, and in place of the audio in the history. */
  private caption(text: string) {
    if (!text) return;
    showYou(text, false);
    vlog('you', { text, ms_to_words: this.heardAt ? Math.round(performance.now() - this.heardAt) : undefined });
    for (let i = this.contents.length - 1; i >= 0; i--) {
      const c = this.contents[i];
      if (c.role === 'user' && c.parts.some(p => p.inlineData)) { c.parts = [{ text }]; break; }
    }
  }

  private latency() {
    if (!this.heardAt) return undefined;
    const ms = Math.round(performance.now() - this.heardAt);
    useStore.getState().setLatency(ms);
    this.heardAt = 0;
    return ms;
  }

  /** History sent with each turn. Older tool results keep only what she said (their data lists are the costly part);
   *  the last 2 owner requests keep everything, so follow-ups ("uska letter dikhao") still work. Max ~24 entries. */
  private trimmed() {
    if (this.contents.length > 24) {
      let i = this.contents.length - 24;
      while (i < this.contents.length && !(this.contents[i].role === 'user' && this.contents[i].parts.some(p => 'text' in p))) i++;
      this.contents = this.contents.slice(i);
    }
    const asks = this.contents.map((c, i) => (c.role === 'user' && c.parts.some(p => 'text' in p || p.inlineData) ? i : -1)).filter(i => i >= 0);
    const keepFrom = import.meta.env.DEV && (window as any).__noSlim ? 0 : asks.length > 2 ? asks[asks.length - 2] : 0; // dev switch for A/B tests
    this.contents.forEach((c, i) => {
      if (i >= keepFrom) return;
      for (const p of c.parts) if (p.functionResponse?.response && !p.functionResponse.slim) {
        const r = p.functionResponse.response;
        p.functionResponse.response = { ok: r.ok !== false, ...(r.say ? { say: r.say } : {}) };
        p.functionResponse.slim = true;
      }
    });
    return this.contents.map(c => ({ role: c.role, parts: c.parts.map(p => (p.functionResponse?.slim ? { functionResponse: { ...p.functionResponse, slim: undefined } } : p)) }));
  }
}

/** USD for one call at gemini-3.5-flash-lite rates (input $0.30/M, cached $0.03/M, output $2.50/M). */
function cost(u: { prompt: number; cached: number; out: number }) {
  return +(((u.prompt - u.cached) * 0.30 + u.cached * 0.03 + u.out * 2.5) / 1e6).toFixed(6);
}

/** Same message, ignoring case, spaces and punctuation ("Dukaan khul gaya." vs "Dukaan khul gaya") or a near-copy. */
function same(a: string, b: string) {
  const n = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const x = n(a), y = n(b);
  return x === y || (x.length > 12 && (y.includes(x) || x.includes(y)));
}

/** The owner's words on screen: one line that grows while they talk, fixed when the sentence ends. */
function showYou(text: string, partial: boolean) {
  useStore.setState(s => {
    const lines = s.lines.filter(l => !l.partial); // at most one growing line, always the newest
    lines.push({ who: 'you', text, ...(partial ? { partial: true } : {}) });
    return { lines };
  });
}
function dropPartial() {
  useStore.setState(s => (s.lines.some(l => l.partial) ? { lines: s.lines.filter(l => !l.partial) } : {}));
}
