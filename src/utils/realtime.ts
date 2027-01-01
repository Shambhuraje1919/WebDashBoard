// Voice facade: picks the provider (OpenAI → Gemini fallback) and owns mic + AudioContext.
import { api } from './api';
import { useStore } from './store';
import { OpenAIVoice } from './voice/openai';
import { GeminiVoice } from './voice/gemini';
import type { Driver, VoiceSession } from './voice/types';
import { vlog } from './voice/log';
import { takeAudioContext } from './audioUnlock';
import { TextVoice } from './voice/text';

class Realtime {
  private driver: Driver | null = null;
  private ctx: AudioContext | null = null;
  private mic: MediaStream | null = null;
  private token: Promise<VoiceSession> | null = null;
  private tokenAt = 0;
  private starting = false;
  // Staff logins: clip → text AI → tools, captions only (cheap). Gemini Live (she speaks) is the owner's.
  private text: TextVoice | null = null;
  onSave: (() => Promise<string>) | null = null;

  /** Fetch a token ahead of time so tapping the orb connects instantly. */
  /** Drop the ready token: settings that shape the call (language, voice, name) changed. */
  forgetToken() { this.token = null; }

  prefetch() {
    if (useStore.getState().role !== 'Owner') return; // Live tokens only for the owner, once the login is known (staff: refused)
    if (!this.token || Date.now() - this.tokenAt > 8 * 60_000) {
      this.tokenAt = Date.now();
      const p = api.session() as Promise<VoiceSession>;
      p.catch(() => { if (this.token === p) this.token = null; }); // no unhandled rejection; retry on tap
      this.token = p;
    }
  }

  get connected() { return !!this.driver || !!this.text || this.starting; }
  get provider() { return this.text ? 'text' : this.driver instanceof GeminiVoice ? 'gemini' : this.driver ? 'openai' : null; }

  async start() {
    if (this.driver || this.text || this.starting) return;
    if (staff()) return this.startText();
    this.starting = true;
    voiceBus?.postMessage('start'); // only one live voice: any other tab / old copy stops
    const st = useStore.getState();
    st.setError(null);
    st.setVoice('connecting');
    // Must happen synchronously inside the tap (iOS Safari audio unlock).
    this.ctx = takeAudioContext(); // unlocked by the sign-in click when there was one
    const resumed = this.ctx.resume();
    try {
      this.prefetch();
      const [first, mic] = await Promise.all([
        this.token!,
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }),
        resumed,
      ]);
      this.token = null; // tokens are single use
      this.mic = mic;

      try {
        await this.open(first);
      } catch (e) {
        // OpenAI failed but Gemini is configured → fall back without making the owner retry.
        if (first.provider === 'openai' && first.providers.includes('gemini')) {
          console.warn('[voice] OpenAI failed, falling back to Gemini:', (e as Error).message);
          (this.driver as Driver | null)?.stop();
          this.driver = null;
          await this.open(await api.session('gemini') as VoiceSession);
        } else throw e;
      }
    } catch (e) {
      this.fail(friendly(e as Error));
    } finally {
      this.starting = false;
      this.prefetch(); // next session ready
    }
  }

  private async open(s: VoiceSession, resumeNote?: string) {
    const d = this.make(s);
    d.resumeNote = resumeNote;
    this.driver = d;
    await d.connect(s, this.mic!);
  }

  private make(s: VoiceSession): Driver {
    const getSave = () => this.onSave;
    const d: Driver = s.provider === 'gemini' ? new GeminiVoice(this.ctx!, getSave) : new OpenAIVoice(this.ctx!, getSave);
    d.onDrop = msg => { if (d === this.driver) void this.reconnect(msg); };
    d.onGoAway = ms => { void this.renew(d, ms); };
    return d;
  }

  private renewing: Driver | null = null;
  /**
   * Google ends a Live connection every ~10 min (it warns first with GoAway). Move to a new connection that
   * resumes the SAME conversation (Google's resume handle): no greeting, no apology, nothing lost.
   * Waits for a quiet moment (not while she talks or tools run), but switches before the cut. true = moved.
   */
  private async renew(old: Driver, ms: number, fromDrop = false): Promise<boolean> {
    if (!(old instanceof GeminiVoice) || !old.resumeHandle || this.renewing === old || old !== this.driver || !this.mic || !this.ctx) return false;
    this.renewing = old;
    try {
      const until = Date.now() + Math.max(0, ms - 3000);
      while (old.busy && !old.ended && Date.now() < until && this.driver === old) await new Promise(r => setTimeout(r, 200));
      if (this.driver !== old) return false;
      const s = await api.session('gemini', old.resumeHandle) as VoiceSession;
      if (this.driver !== old || !this.mic) return false; // stopped meanwhile
      // Google allows one connection per conversation: close the old one first (~1 s gap, at a quiet moment).
      const handle = old.resumeHandle;
      old.onDrop = null;
      old.stop();
      vlog('resume', { handle: handle.slice(0, 8) });
      const d = this.make(s) as GeminiVoice;
      d.quiet = true;
      this.driver = d;
      await d.connect(s, this.mic);
      return true;
    } catch (e) {
      console.warn('[voice] resume failed:', (e as Error).message);
      if (fromDrop && this.driver === old) return false; // reconnect() goes on the usual way
      if (this.driver === old && !old.ended && old.onDrop) return false; // GoAway: token failed, old line still fine
      // Line gone (we closed it, or the new one failed): reconnect the usual way (fresh session, short apology).
      if (this.mic) void this.reconnect('Gemini connection closed');
      return true;
    } finally {
      this.renewing = null;
      this.prefetch();
    }
  }

  /**
   * Voice changed (Settings or "aadmi ki awaaz"): Gemini fixes the voice per connection, so move to a new one
   * with the new voice that resumes the SAME conversation (like renew): no greeting, nothing lost, ~1 s.
   * Waits until she finishes her sentence. Not talking: the next start simply uses the new voice.
   */
  async switchVoice() {
    this.forgetToken(); // a prefetched token still has the old voice
    const d = this.driver;
    if (!d || !this.mic) return;
    if (await this.renew(d, 15_000)) return;
    // no resume handle yet (just started): restart the usual way
    this.stop();
    await new Promise(r => setTimeout(r, 400));
    void this.start();
  }

  private drops: number[] = [];
  /** The line dropped (network, server timeout): reconnect quietly and carry on from the last question.
   *  Mic, audio and the draft on screen stay as they are. Gives up after 3 drops in 2 minutes. */
  private async reconnect(msg: string) {
    const now = Date.now();
    this.drops = this.drops.filter(t => now - t < 120_000);
    if (this.drops.length >= 3 || !this.mic || !this.ctx) return this.fail(msg);
    this.drops.push(now);
    // Dropped without warning: resume the same conversation quietly when Google gave a handle.
    if (await this.renew(this.driver!, 0, true)) return;
    if (!this.mic || !this.ctx) return;
    this.driver?.stop();
    this.driver = null;
    useStore.getState().setVoice('connecting');
    // Her last real line: without earlier "line kat gayi" apologies, or each drop would stack another one.
    const lastAi = ([...useStore.getState().lines].reverse().find(l => l.who === 'ai')?.text ?? '')
      .replace(/^(\s*Maaf kijiye, line kat gayi thi\.)+\s*/, '');
    const resume = `The connection dropped for a moment and is back. Everything recorded so far is still on screen, unchanged. `
      + `Say exactly: "Maaf kijiye, line kat gayi thi.${lastAi ? ` ${lastAi}` : ' Boliye?'}" Then continue as before.`;
    try {
      this.prefetch();
      const s = await this.token!;
      this.token = null;
      await this.open(s, resume);
    } catch (e) {
      this.fail(friendly(e as Error));
    } finally {
      this.prefetch();
    }
  }

  private async startText() {
    this.starting = true;
    voiceBus?.postMessage('start');
    const st = useStore.getState();
    st.setError(null);
    st.setVoice('connecting');
    try {
      const d = new TextVoice(() => this.onSave, msg => this.fail(msg));
      this.text = d;
      await d.connect();
    } catch (e) {
      this.fail(friendly(e as Error));
    } finally {
      this.starting = false;
    }
  }

  stop() {
    this.text?.stop();
    this.text = null;
    this.driver?.stop();
    this.driver = null;
    this.mic?.getTracks().forEach(t => t.stop());
    this.mic = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    useStore.getState().setVoice('off');
  }

  level() { return this.text?.level() ?? this.driver?.level() ?? 0; }
  bands(n: number) { return this.text?.bands(n) ?? this.driver?.bands?.(n) ?? null; }

  /** Owner taps while she talks: stop her voice, keep listening. */
  interrupt() { if (this.text) this.text.interrupt(); else this.driver?.interrupt('tap'); }

  /** Tell the model about something that happened outside voice (doc upload, manual edit). */
  note(text: string, respond = true) { if (this.text) this.text.note(text, respond); else this.driver?.note(text, respond); }

  private fail(msg: string) {
    this.stop();
    const st = useStore.getState();
    st.setVoice('error');
    st.setError(msg);
  }
}

const staff = () => useStore.getState().role === 'Staff';

function friendly(e: Error) {
  if (e.name === 'NotAllowedError') return 'Microphone permission denied. Allow the mic and tap again.';
  if (e.name === 'NotFoundError') return 'No microphone found.';
  return e.message;
}

export const rt = new Realtime();
// One voice at a time across tabs, and an old copy left by a hot reload hangs up.
const voiceBus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('freedive-voice') : null;
if (voiceBus) voiceBus.onmessage = e => { if (e.data === 'start' && rt.connected) rt.stop(); };
import.meta.hot?.dispose(() => { rt.stop(); voiceBus?.close(); });
// Dev only: lets a test script type owner lines into a live session (rt.note(text)).
if (import.meta.env.DEV) {
  // A hot reload can leave an older copy still on the line: hang it up before taking its place.
  const w = window as unknown as { rt?: Realtime };
  if (w.rt && w.rt !== rt && w.rt.connected) w.rt.stop();
  w.rt = rt;
}
