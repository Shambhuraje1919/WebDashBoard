// "Galti ho gayi, wapas karo": every change made by voice leaves a way back. Newest first, last 20 kept.
interface Step { label: string; run: () => Promise<unknown> | unknown; at: number }
const stack: Step[] = [];

export function pushUndo(label: string, run: Step['run']) {
  stack.push({ label, run, at: Date.now() });
  if (stack.length > 20) stack.shift();
  // Deletes show a big "Wapas karo" button for a few seconds (UndoToast).
  if (/delete|hata/i.test(label) && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('undotoast', { detail: label }));
}

export async function undoLast(): Promise<{ ok: boolean; say: string }> {
  const s = stack.pop();
  if (!s) return { ok: false, say: 'Wapas karne ko kuch nahi hai.' };
  try {
    await s.run();
    const { refreshData } = await import('../api');
    await refreshData().catch(() => {});
    return { ok: true, say: `Wapas kar diya: ${s.label}.` };
  } catch (e) {
    return { ok: false, say: `Wapas nahi ho paya: ${(e as Error).message}` };
  }
}
export const undoCount = () => stack.length;
