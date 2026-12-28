import { useStore } from '../store';
import { buildScheme, nextAsk } from '../../domain/draft';

const EMPTY = { products: [], prices: [], shops: [], suppliers: [] };

/** What still blocks saving/activation, computed locally (no network) so tool replies are instant. */
export function missing() {
  const st = useStore.getState();
  return buildScheme(st.draft, st.catalog ?? EMPTY).blockers;
}

/** Tool reply: what is missing plus the exact next line to say, so the model says little and fast. */
function status() {
  const st = useStore.getState();
  const miss = missing();
  return { missing: miss, say: miss.length ? nextAsk(miss, st.draft, st.catalog ?? EMPTY) : 'Save karun?' };
}

/** Shared tool handler for both providers. Returns the JSON result sent back to the model. */
export async function runTool(name: string, args: any, onSave: (() => Promise<string>) | null): Promise<Record<string, unknown>> {
  const st = useStore.getState();
  try {
    if (name === 'update_scheme') {
      st.setDraft(args?.fields || {});
      return { ok: true, ...status() };
    }
    if (name === 'save_scheme') {
      const s = status();
      if (s.missing.length) return { ok: false, ...s };
      if (!onSave) return { ok: false, error: 'Record page is closed; nothing saved', say: 'Save nahi hua, Record page kholiye.' };
      const id = await onSave();
      return { ok: true, id, say: 'Saved. Agla scheme?' };
    }
    return { ok: false, error: 'unknown tool' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
