// OpenAI Realtime over WebRTC: browser ↔ OpenAI, nothing of ours in the audio path.
import { greetingNote } from '../alerts';
import { useStore } from '../store';
import { runTool } from './tools';
import { rms, freq, type Driver, type VoiceSession } from './types';

export class OpenAIVoice implements Driver {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private micAn: AnalyserNode | null = null;
  private outAn: AnalyserNode | null = null;
  private buf = new Uint8Array(256);
  private stoppedAt = 0;
  onDrop: ((msg: string) => void) | null = null;
  resumeNote?: string;

  constructor(private ctx: AudioContext, private onSave: () => (() => Promise<string>) | null) {}

  async connect(s: VoiceSession, mic: MediaStream) {
    this.micAn = this.analyser(mic);
    const pc = new RTCPeerConnection();
    this.pc = pc;
    this.audioEl = new Audio();
    this.audioEl.autoplay = true;
    (this.audioEl as any).playsInline = true;
    pc.ontrack = e => { this.audioEl!.srcObject = e.streams[0]; this.outAn = this.analyser(e.streams[0]); };
    pc.addTrack(mic.getAudioTracks()[0], mic);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') this.onDrop?.('Connection lost');
    };

    const dc = pc.createDataChannel('oai-events');
    this.dc = dc;
    dc.onmessage = e => this.onEvent(JSON.parse(e.data));
    const opened = new Promise<void>((res, rej) => { dc.onopen = () => res(); setTimeout(() => rej(new Error('OpenAI timeout')), 8000); });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const r = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST', body: offer.sdp,
      headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/sdp' },
    });
    if (!r.ok) throw new Error(`OpenAI connect failed (${r.status})`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await r.text() });
    await opened;
    useStore.getState().setVoice('idle');
    this.send({ type: 'response.create', response: { instructions: this.resumeNote ?? greetingNote() } });
  }

  stop() {
    this.dc?.close();
    this.pc?.close();
    if (this.audioEl) this.audioEl.srcObject = null;
    this.pc = this.dc = null;
    this.micAn = this.outAn = null;
  }

  interrupt() {
    if (useStore.getState().voice !== 'speaking') return;
    this.send({ type: 'response.cancel' });
    this.send({ type: 'output_audio_buffer.clear' });
    useStore.getState().setVoice('listening');
  }

  bands(n: number) {
    return freq(useStore.getState().voice === 'speaking' ? this.outAn : this.micAn, n);
  }

  level() {
    return rms(useStore.getState().voice === 'speaking' ? this.outAn : this.micAn, this.buf);
  }

  note(text: string, respond: boolean) {
    this.send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    if (respond) this.send({ type: 'response.create' });
  }

  private analyser(stream: MediaStream) {
    const an = this.ctx.createAnalyser();
    an.fftSize = 256;
    this.ctx.createMediaStreamSource(stream).connect(an);
    return an;
  }

  private send(ev: object) {
    if (this.dc?.readyState === 'open') this.dc.send(JSON.stringify(ev));
  }

  private async onEvent(ev: any) {
    const st = useStore.getState();
    switch (ev.type) {
      case 'input_audio_buffer.speech_started': st.setVoice('listening'); break;
      case 'input_audio_buffer.speech_stopped': this.stoppedAt = performance.now(); st.setVoice('thinking'); break;
      case 'output_audio_buffer.started':
        if (this.stoppedAt) { st.setLatency(Math.round(performance.now() - this.stoppedAt)); this.stoppedAt = 0; }
        st.setVoice('speaking');
        break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared': st.setVoice('idle'); break;
      case 'conversation.item.input_audio_transcription.completed':
        if (ev.transcript?.trim()) st.addLine({ who: 'you', text: ev.transcript.trim() });
        break;
      case 'response.output_audio_transcript.done':
        if (ev.transcript?.trim()) st.addLine({ who: 'ai', text: ev.transcript.trim() });
        break;
      case 'response.function_call_arguments.done': {
        let args = {};
        try { args = JSON.parse(ev.arguments || '{}'); } catch { /* bad JSON → tool reports error */ }
        const output = await runTool(ev.name, args, this.onSave());
        this.send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: ev.call_id, output: JSON.stringify(output) } });
        this.send({ type: 'response.create' });
        break;
      }
      case 'error': console.warn('[openai] error', ev.error); break;
    }
  }
}
