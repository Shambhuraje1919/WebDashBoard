// Voice facade: picks the provider (OpenAI → Gemini fallback) and owns mic + AudioContext.
import { api } from './api';
import { useStore } from './store';
import { OpenAIVoice } from './voice/openai';
import { GeminiVoice } from './voice/gemini';
import type { Driver, VoiceSession } from './voice/types';

class Realtime {
  private driver: Driver | null = null;
  private ctx: AudioContext | null = null;
  private mic: MediaStream | null = null;
  private token: Promise<VoiceSession> | null = null;
  private tokenAt = 0;
  private starting = false;
  onSave: (() => Promise<string>) | null = null;

  /** Fetch a token ahead of time so tapping the orb connects instantly. */
  prefetch() {
    if (!this.token || Date.now() - this.tokenAt > 8 * 60_000) {
      this.tokenAt = Date.now();
      const p = api.session() as Promise<VoiceSession>;
      p.catch(() => { if (this.token === p) this.token = null; }); // no unhandled rejection; retry on tap
      this.token = p;
    }
  }

  get connected() { return !!this.driver || this.starting; }
  get provider() { return this.driver instanceof GeminiVoice ? 'gemini' : this.driver ? 'openai' : null; }

  async start() {
    if (this.driver || this.starting) return;
    this.starting = true;
    const st = useStore.getState();
    st.setError(null);
    st.setVoice('connecting');
    // Must happen synchronously inside the tap (iOS Safari audio unlock).
    this.ctx = new AudioContext();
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

  private async open(s: VoiceSession) {
    const getSave = () => this.onSave;
    const d: Driver = s.provider === 'gemini' ? new GeminiVoice(this.ctx!, getSave) : new OpenAIVoice(this.ctx!, getSave);
    d.onDrop = msg => this.fail(msg);
    this.driver = d;
    await d.connect(s, this.mic!);
  }

  stop() {
    this.driver?.stop();
    this.driver = null;
    this.mic?.getTracks().forEach(t => t.stop());
    this.mic = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    useStore.getState().setVoice('off');
  }

  level() { return this.driver?.level() ?? 0; }

  /** Tell the model about something that happened outside voice (doc upload, manual edit). */
  note(text: string, respond = true) { this.driver?.note(text, respond); }

  private fail(msg: string) {
    this.stop();
    const st = useStore.getState();
    st.setVoice('error');
    st.setError(msg);
  }
}

function friendly(e: Error) {
  if (e.name === 'NotAllowedError') return 'Microphone permission denied. Allow the mic and tap again.';
  if (e.name === 'NotFoundError') return 'No microphone found.';
  return e.message;
}

export const rt = new Realtime();
// Dev only: lets a test script type owner lines into a live session (rt.note(text)).
if (import.meta.env.DEV) (window as unknown as { rt: Realtime }).rt = rt;
