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
  /** Text into the conversation (doc upload, manual edits). */
  note(text: string, respond: boolean): void;
  onDrop: ((msg: string) => void) | null;
}

export function rms(an: AnalyserNode | null, buf: Uint8Array<ArrayBuffer>) {
  if (!an) return 0;
  an.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
  return Math.min(1, Math.sqrt(sum / buf.length) * 4);
}
