// Voice conversation log: voice runs browser ↔ provider directly, so the server never sees it.
// Events are batched and sent to /api/voice/log (server log + data/voice-log.jsonl) to debug calls.
import { api } from '../api';

let buf: Record<string, unknown>[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let call = '';
let t0 = 0;

export function vlogStart(provider: string, model: string) {
  call = Math.random().toString(36).slice(2, 8);
  t0 = performance.now();
  vlog('start', { provider, model, ua: navigator.userAgent.slice(0, 80) });
}

export function vlog(ev: string, data: Record<string, unknown> = {}) {
  buf.push({ call, t: Math.round(performance.now() - t0), ev, ...data });
  if (!timer) timer = setTimeout(vlogFlush, 2000);
}

export function vlogFlush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!buf.length) return;
  const events = buf;
  buf = [];
  api.voiceLog(events).catch(() => {});
}
