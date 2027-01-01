// "Galti ho gayi, wapas karo": every change made by voice leaves a way back. Newest first, last 20 kept.
interface Step { label: string; run: () => Promise<unknown> | unknown; at: number }
const stack: Step[] = [];

export function pushUndo(label: string, run: Step['run']) {
  stack.push({ label, run, at: Date.now() });
  if (stack.length > 20) stack.shift();
}

// Gemini sometimes sends one "wapas karo" as two undo calls: a second one this soon is that echo, not a second undo.
const ECHO_MS = 3_000;
let lastUndo = 0;
const UNDO_MAX_AGE_MS = 15 * 60_000;

export async function undoLast(): Promise<{ ok: boolean; say: string; duplicate?: boolean }> {
  if (Date.now() - lastUndo < ECHO_MS) return { ok: true, say: '', duplicate: true };
  lastUndo = Date.now();
  // "galat hai" hours later must not undo something old the owner has forgotten: only recent changes
  if (stack.length && Date.now() - stack[stack.length - 1].at > UNDO_MAX_AGE_MS) return { ok: false, say: 'Kaunsi entry? Naam boliye.' };
  const s = stack.pop();
  if (!s) return { ok: false, say: 'Wapas karne ko kuch nahi hai.' };
  try {
    await s.run();
    const { refreshData } = await import('../api');
    await refreshData().catch(() => {});
    return { ok: true, say: `Wapas kar diya: ${s.label}.` };
  } catch (e) {
    return { ok: false, say: `Wapas nahi ho payi: ${(e as Error).message}` };
  }
}
export const undoCount = () => stack.length;
