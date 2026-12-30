// Mic → one Opus clip per sentence (WAV if the phone cannot encode Opus). Gemini hears the clip (no separate speech-to-text).
// 16 kHz mono PCM16 from the AudioWorklet; a simple voice detector cuts a sentence when the owner stops talking.
import { takeAudioContext } from '../audioUnlock';
import { toOggOpus } from './opus';

const CHUNK_MS = 20;
const START_CHUNKS = 3;          // 60 ms of voice starts a sentence
const END_SILENCE_MS = 500;      // this much quiet ends it
const MIN_SPEECH_MS = 250;       // shorter = a cough or a knock: dropped
const MAX_MS = 20_000;           // a sentence never runs longer than this
const PRE_ROLL_CHUNKS = 15;      // keep 300 ms before the start so the first syllable is not cut

export interface MicEvents {
  /** Owner started talking. */
  speaking(): void;
  /** Owner stopped talking: the clip is on its way (instant feedback). */
  ended(): void;
  /** One finished sentence, base64, with its type (audio/ogg or audio/wav). */
  clip(base64: string, mime: string, ms: number): void;
  error(msg: string): void;
}

export class MicRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private an: AnalyserNode | null = null;
  private buf = new Uint8Array(256);
  private pre: Int16Array[] = [];
  private rec: Int16Array[] = [];
  private loudRun = 0;
  private quietMs = 0;
  private speechMs = 0;
  private floor = 0.008;        // background noise level, learnt while nobody talks
  private paused = false;

  async start(on: MicEvents) {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const n = (e as Error).name;
      return on.error(n === 'NotAllowedError' ? 'Microphone permission denied. Allow the mic and tap again.' : n === 'NotFoundError' ? 'No microphone found.' : (e as Error).message);
    }
    this.ctx = takeAudioContext(); // unlocked by the sign-in click when there was one
    await this.ctx.resume();
    await this.ctx.audioWorklet.addModule('/pcm-worklet.js');
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.an = this.ctx.createAnalyser(); this.an.fftSize = 256;
    this.node = new AudioWorkletNode(this.ctx, 'pcm16');
    const mute = this.ctx.createGain(); mute.gain.value = 0;
    src.connect(this.an);
    src.connect(this.node).connect(mute).connect(this.ctx.destination);
    this.node.port.onmessage = e => this.onChunk(new Int16Array(e.data as ArrayBuffer), on);
  }

  /** While paused, sound is ignored (nothing is cut into sentences). */
  pause(p: boolean) { this.paused = p; if (p) this.reset(); }

  stop() {
    if (this.node) this.node.port.onmessage = null;
    this.node?.disconnect();
    this.stream?.getTracks().forEach(t => t.stop());
    this.ctx?.close().catch(() => {});
    this.ctx = null; this.stream = null; this.node = null; this.an = null;
  }

  /** Mic loudness 0..1 for the orb. */
  level() {
    if (!this.an) return 0;
    this.an.getByteTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) { const x = (this.buf[i] - 128) / 128; s += x * x; }
    return Math.min(1, Math.sqrt(s / this.buf.length) * 4);
  }
  analyser() { return this.an; }

  private reset() { this.rec = []; this.loudRun = 0; this.quietMs = 0; this.speechMs = 0; }

  private onChunk(pcm: Int16Array, on: MicEvents) {
    if (this.paused) return;
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    const lvl = Math.sqrt(sum / pcm.length) / 32768;
    const threshold = Math.max(0.02, this.floor * 3); // a noisy shop raises the bar
    const loud = lvl > threshold;

    if (!this.rec.length) {
      // Waiting for speech: remember a little audio, learn the noise floor.
      this.pre.push(pcm); if (this.pre.length > PRE_ROLL_CHUNKS) this.pre.shift();
      if (!loud) { this.floor = this.floor * 0.98 + lvl * 0.02; this.loudRun = 0; return; }
      if (++this.loudRun < START_CHUNKS) return;
      this.rec = [...this.pre]; this.pre = [];
      this.speechMs = this.loudRun * CHUNK_MS; this.quietMs = 0;
      on.speaking();
      return;
    }

    this.rec.push(pcm);
    if (loud) { this.speechMs += CHUNK_MS; this.quietMs = 0; } else this.quietMs += CHUNK_MS;
    const total = this.rec.length * CHUNK_MS;
    if (this.quietMs < END_SILENCE_MS && total < MAX_MS) return;

    const chunks = this.rec, speech = this.speechMs, quiet = this.quietMs;
    this.reset();
    if (speech < MIN_SPEECH_MS) return;
    // Drop most of the trailing silence (keep 200 ms) before sending.
    const keep = chunks.slice(0, Math.max(1, chunks.length - Math.max(0, Math.floor(quiet / CHUNK_MS) - 10)));
    on.ended();
    toOggOpus(keep).catch(() => null).then(ogg => {
      if (ogg) on.clip(b64(ogg), 'audio/ogg', total); else on.clip(b64(wav(keep)), 'audio/wav', total);
    });
  }
}

/** PCM16 16 kHz mono chunks → WAV file bytes. */
function wav(chunks: Int16Array[]) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, n * 2, true);
  let o = 44;
  for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) out.setInt16(o, c[i], true);
  return new Uint8Array(out.buffer);
}

function b64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
