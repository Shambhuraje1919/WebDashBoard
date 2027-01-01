// Gemini Live over WebSocket, browser ↔ Google directly with a single-use ephemeral token.
// In: mic → AudioWorklet → 16 kHz PCM16, 20 ms chunks. Out: 24 kHz PCM16, scheduled gaplessly.
import { greetingNote } from '../alerts';
import { GoogleGenAI, type LiveServerMessage, type Session } from '@google/genai';
import { useStore } from '../store';
import { runTool, newTurn, inOrder } from './tools';
import { rms, freq, type Driver, type VoiceSession } from './types';
import { vlog, vlogFlush, vlogStart } from './log';
import { clean } from './clean';
import { voiceMode } from './mode';
import { currentQuestion } from '../onboard';
import { robotChain, type RobotChain } from './robot';

const SPEECH_RMS = 0.02; // local voice-activity threshold (orb state + latency timing)
const ECHO_RMS = 0.08;   // while the assistant talks, only louder (direct) speech gets through
const BARGE_RMS = 0.12;  // this loud for ~3 chunks while she talks = the owner is interrupting


export class GeminiVoice implements Driver {
  private session: Session | null = null;
  private worklet: AudioWorkletNode | null = null;
  private micSrc: MediaStreamAudioSourceNode | null = null;
  private micAn: AnalyserNode | null = null;
  private outAn: AnalyserNode | null = null;
  private outGain: GainNode | null = null;
  private robot: RobotChain | null = null;
  private unRobot: (() => void) | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private buf = new Uint8Array(256);
  private lastVoiceAt = 0;
  private waitingFirstAudio = true;
  private inText = '';
  private outText = '';
  private closed = false;
  private loudRun = 0;
  private turnOpen = false;  // the assistant's current reply is still arriving
  private muted = false;     // owner stopped her: drop the rest of this reply's audio

  /** Stop her talking now (tap or talking over her). The call stays on. */
  interrupt(by: 'tap' | 'voice' = 'tap') {
    if (!this.sources.size && !this.turnOpen) return;
    vlog('interrupt', { by, aiSoFar: this.outText.trim() });
    if (this.turnOpen) this.muted = true;
    // Caption what was actually heard, now (the rest of her reply is dropped).
    const heard = clean(this.outText);
    if (heard) { useStore.getState().addLine({ who: 'ai', text: heard + ' …' }); vlog('ai', { text: this.outText.trim() + ' …', cut: true }); }
    this.outText = '';
    this.flushPlayback();
    this.waitingFirstAudio = true;
    useStore.getState().setVoice('listening');
  }
  onDrop: ((msg: string) => void) | null = null;
  onGoAway: ((ms: number) => void) | null = null;
  resumeNote?: string;
  /** Resumed connection: the conversation continues, so no greeting. */
  quiet = false;
  /** Her opening hello is playing: the mic sends silence, so a loud phone speaker can't make her answer herself. */
  private greeting = false;
  private greetCap = 0; // never longer than 8 s, even if her hello never arrives
  private greetEnd = Infinity; // audio-clock time her hello finishes playing (known once its turn is complete)
  /** Latest handle from Google to resume this conversation on a new connection ('' = none yet). */
  resumeHandle = '';
  /** Google closed this connection. */
  ended = false;
  private toolsRunning = 0;

  /** True while she is talking, a reply is arriving, or tools are running: not a moment to switch lines. */
  get busy() { return this.turnOpen || this.sources.size > 0 || this.toolsRunning > 0; }

  constructor(private ctx: AudioContext, private onSave: () => (() => Promise<string>) | null) {}

  async connect(s: VoiceSession, mic: MediaStream) {
    const ctx = this.ctx;
    // Output chain: sources → gain → analyser (her real voice: lip sync, ring)
    //                                → robot effect (Settings: Normal / Light / Medium / Strong) → speakers
    this.outGain = ctx.createGain();
    this.outAn = ctx.createAnalyser();
    this.outAn.fftSize = 256;
    this.outGain.connect(this.outAn);
    this.robot = robotChain(ctx, ctx.destination, useStore.getState().profile.robot ?? 0);
    this.outGain.connect(this.robot.input);
    // changed in Settings while she talks: the new level is heard at once
    this.unRobot = useStore.subscribe(s => this.robot?.set(s.profile.robot ?? 0));

    // Input chain: mic → analyser + worklet (worklet → muted gain so it keeps being pulled)
    await ctx.audioWorklet.addModule('/pcm-worklet.js');
    this.micSrc = ctx.createMediaStreamSource(mic);
    this.micAn = ctx.createAnalyser();
    this.micAn.fftSize = 256;
    this.worklet = new AudioWorkletNode(ctx, 'pcm16');
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.micSrc.connect(this.micAn);
    this.micSrc.connect(this.worklet).connect(mute).connect(ctx.destination);

    const ai = new GoogleGenAI({ apiKey: s.token, httpOptions: { apiVersion: 'v1alpha' } });
    let opened!: () => void;
    const ready = new Promise<void>((res, rej) => { opened = res; setTimeout(() => rej(new Error('Gemini timeout')), 8000); });

    this.session = await ai.live.connect({
      model: s.model,
      config: s.config as any,
      callbacks: {
        onopen: () => opened(),
        onmessage: m => this.onMessage(m),
        onerror: e => { console.warn('[gemini] error', e); vlog('error', { msg: String((e as ErrorEvent).message ?? e) }); },
        onclose: e => { this.ended = true; vlog('close', { code: e.code, reason: e.reason, byUs: this.closed }); vlogFlush(); if (!this.closed) this.onDrop?.(e.reason || 'Gemini connection closed'); },
      },
    });
    await ready;
    vlogStart('gemini', s.model);

    // Stream mic only after the socket is open.
    this.worklet.port.onmessage = e => this.onMicChunk(e.data as ArrayBuffer);
    useStore.getState().setVoice('idle');
    if (!this.quiet) (this.resumeNote ? Promise.resolve(this.resumeNote)
      : voiceMode.onboard ? Promise.resolve(`Say exactly: "${currentQuestion()}"`) : greetingNote()).then(t => { this.greeting = !this.resumeNote && !voiceMode.onboard; this.greetCap = this.ctx.currentTime + 8; this.note(t, true); });
  }

  stop() {
    if (!this.closed) { vlog('stop'); vlogFlush(); }
    this.closed = true;
    this.flushPlayback();
    if (this.worklet) this.worklet.port.onmessage = null;
    this.micSrc?.disconnect();
    this.worklet?.disconnect();
    this.outGain?.disconnect();
    this.unRobot?.(); this.unRobot = null;
    this.robot?.stop(); this.robot = null;
    try { this.session?.close(); } catch { /* already closed */ }
    this.session = null;
  }

  bands(n: number) {
    return freq(useStore.getState().voice === 'speaking' ? this.outAn : this.micAn, n);
  }

  level() {
    return rms(useStore.getState().voice === 'speaking' ? this.outAn : this.micAn, this.buf);
  }

  note(text: string, respond: boolean) {
    this.session?.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: respond });
  }

  private onMicChunk(ab: ArrayBuffer) {
    if (!this.session) return;
    const pcm = new Int16Array(ab);
    // Local VAD: drives orb state and the latency timer.
    let sum = 0;
    for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i];
    const level = Math.sqrt(sum / pcm.length) / 32768;
    const st = useStore.getState();
    const now = performance.now();
    // Echo guard: while the assistant is speaking (and 300 ms after), the speaker leaks into the mic and the
    // model "hears itself". Send silence then, unless the owner is clearly louder (barge-in still works).
    const playing = this.sources.size > 0 || this.ctx.currentTime < this.nextTime + 0.3;
    if (this.greeting && (this.ctx.currentTime > this.greetEnd + 0.4 || this.ctx.currentTime > this.greetCap)) this.greeting = false;
    if ((playing || this.greeting) && (this.greeting || level < ECHO_RMS)) {
      this.loudRun = 0;
      this.session.sendRealtimeInput({ audio: { data: toB64(new Uint8Array(ab.byteLength)), mimeType: 'audio/pcm;rate=16000' } });
      return;
    }
    // Owner talks over the assistant, clearly and for a moment: stop her voice here at once
    // (Gemini's own "interrupted" comes a bit later). Higher bar than ECHO_RMS so her own echo never cuts her off.
    if (playing && level >= BARGE_RMS) { if (++this.loudRun >= 3) { this.loudRun = 0; this.interrupt('voice'); } }
    else this.loudRun = 0;
    if (level > SPEECH_RMS) {
      this.lastVoiceAt = now;
      if (st.voice === 'idle' || st.voice === 'thinking') st.setVoice('listening');
    } else if (st.voice === 'listening' && now - this.lastVoiceAt > 350) {
      st.setVoice('thinking');
    }
    this.session.sendRealtimeInput({ audio: { data: toB64(new Uint8Array(ab)), mimeType: 'audio/pcm;rate=16000' } });
  }

  private async onMessage(m: LiveServerMessage) {
    const st = useStore.getState();
    const sc = m.serverContent;
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.resumeHandle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) {
      const ms = Math.round(parseFloat(String(m.goAway.timeLeft ?? '0')) * 1000) || 0;
      vlog('goaway', { ms, handle: !!this.resumeHandle });
      this.onGoAway?.(ms);
    }

    if (sc?.interrupted) {
      // Owner barged in: drop queued audio immediately.
      vlog('interrupted', { aiSoFar: this.outText.trim() });
      this.flushPlayback();
      this.waitingFirstAudio = true;
      this.turnOpen = this.muted = false;
      st.setVoice('listening');
    }

    for (const p of sc?.modelTurn?.parts || []) {
      if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/')) {
        this.turnOpen = true;
        if (!this.muted) this.play(p.inlineData.data);
      }
    }

    if (sc?.inputTranscription?.text) {
      if (!this.inText.trim()) newTurn(); // the owner started a new request
      this.inText += sc.inputTranscription.text;
    }
    if (sc?.outputTranscription?.text) {
      if (this.inText.trim()) { st.addLine({ who: 'you', text: this.inText.trim() }); vlog('you', { text: this.inText.trim() }); this.inText = ''; }
      if (!this.muted) this.outText += sc.outputTranscription.text;
    }
    if (sc?.turnComplete) {
      if (this.greeting && this.greetEnd === Infinity) this.greetEnd = Math.max(this.nextTime, this.ctx.currentTime);
      if (this.inText.trim()) { st.addLine({ who: 'you', text: this.inText.trim() }); vlog('you', { text: this.inText.trim() }); }
      // Transcription sometimes comes back in a stray script ("ÛÛ’Û”"); the audio itself is fine. Keep Latin text only.
      // Stopped by the owner: show only what was actually heard.
      this.turnOpen = this.muted = false;
      const ai = clean(this.outText);
      if (ai) st.addLine({ who: 'ai', text: ai });
      if (this.outText.trim()) vlog('ai', { text: this.outText.trim(), ms: st.latencyMs });
      this.inText = this.outText = '';
      this.waitingFirstAudio = true;
    }

    if (m.toolCall?.functionCalls?.length) {
      const functionResponses = [];
      this.toolsRunning++;
      try {
      for (const fc of inOrder(m.toolCall.functionCalls, f => ({ name: f.name, args: f.args }))) {
        const response = await runTool(fc.name || '', fc.args || {}, this.onSave());
        vlog('tool', { name: fc.name, args: (fc.args as any)?.fields ?? fc.args, say: response.say, missing: response.missing, error: response.error });
        functionResponses.push({ id: fc.id, name: fc.name, response });
      }
      } finally { this.toolsRunning--; }
      this.session?.sendToolResponse({ functionResponses });
    }
  }

  private play(b64: string) {
    const ctx = this.ctx;
    const st = useStore.getState();
    if (this.waitingFirstAudio) {
      this.waitingFirstAudio = false;
      if (this.lastVoiceAt && performance.now() - this.lastVoiceAt < 10_000) st.setLatency(Math.round(performance.now() - this.lastVoiceAt));
    }
    const bytes = fromB64(b64);
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
    const audio = ctx.createBuffer(1, pcm.length, 24000); // browser resamples to ctx rate
    const ch = audio.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;

    const src = ctx.createBufferSource();
    src.buffer = audio;
    src.connect(this.outGain!);
    const t = Math.max(ctx.currentTime + 0.01, this.nextTime);
    src.start(t);
    this.nextTime = t + audio.duration;
    this.sources.add(src);
    st.setVoice('speaking');
    src.onended = () => {
      this.sources.delete(src);
      if (!this.sources.size && useStore.getState().voice === 'speaking') useStore.getState().setVoice('idle');
    };
  }

  private flushPlayback() {
    for (const s of this.sources) { s.onended = null; try { s.stop(); } catch { /* not started */ } }
    this.sources.clear();
    this.nextTime = 0;
  }
}

function toB64(u8: Uint8Array) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function fromB64(b64: string) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}
