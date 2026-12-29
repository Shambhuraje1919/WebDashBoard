export interface VoiceSession {
  provider: 'openai' | 'gemini';
  token: string;
  model: string;
  config?: Record<string, unknown>;
  providers: ('openai' | 'gemini')[];
}

/** One live voice connection. Drivers update the store directly. */
export interface Driver {
  connect(s: VoiceSession, mic: MediaStream): Promise<void>;
  stop(): void;
  /** Loudness 0..1 of whoever is talking (for the orb). */
  level(): number;
  /** Frequency bands 0..1 of whoever is talking (for the glob ring). */
  bands?(n: number): number[];
  /** Text into the conversation (doc upload, manual edits). */
  note(text: string, respond: boolean): void;
  onDrop: ((msg: string) => void) | null;
  /** Set before connect() after a dropped line: said instead of the greeting, so the talk carries on. */
  resumeNote?: string;
  /** Gemini only: Google will end this connection soon (GoAway); time to move to a resumed one. */
  onGoAway?: ((ms: number) => void) | null;
  /** Stop the assistant talking now; the call stays on. */
  interrupt(by?: 'tap' | 'voice'): void;
}

export function rms(an: AnalyserNode | null, buf: Uint8Array<ArrayBuffer>) {
  if (!an) return 0;
  an.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
  return Math.min(1, Math.sqrt(sum / buf.length) * 4);
}

const fbuf = new Uint8Array(1024);
/** n log-spaced bands (~80 Hz–8 kHz) from an analyser, each 0..1. */
export function freq(an: AnalyserNode | null, n: number): number[] {
  if (!an) return Array(n).fill(0);
  const len = an.frequencyBinCount, data = fbuf.subarray(0, len);
  an.getByteFrequencyData(data);
  const hz = an.context.sampleRate / 2 / len, lo = 80, hi = 8000, out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, Math.floor(lo * (hi / lo) ** (i / n) / hz)), b = Math.max(a + 1, Math.floor(lo * (hi / lo) ** ((i + 1) / n) / hz));
    let m = 0; for (let k = a; k < b && k < len; k++) m = Math.max(m, data[k]);
    out.push(m / 255);
  }
  return out;
}
