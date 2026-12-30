// Browsers keep audio paused until the user clicks. An AudioContext made inside a click is allowed to
// play and record, so the sign-in buttons make one here; the voice then starts with it, no extra tap.
let pre: AudioContext | null = null;

/** Call inside a click handler. */
export function unlockAudio() {
  if (pre && pre.state !== 'closed') return;
  try { pre = new AudioContext(); void pre.resume(); } catch { pre = null; }
}

/** True when an unlocked context is waiting: the voice may start without a tap. */
export const audioReady = () => !!pre && pre.state === 'running';

/** The unlocked context (used once), or a new one (fine inside a tap). */
export function takeAudioContext(): AudioContext {
  const c = pre && pre.state !== 'closed' ? pre : new AudioContext();
  pre = null;
  return c;
}
