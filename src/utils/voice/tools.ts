import { useStore } from '../store';
import { buildScheme } from '../../domain/draft';

const EMPTY = { products: [], prices: [], shops: [], suppliers: [] };

/** What still blocks saving/activation, computed locally (no network) so tool replies are instant. */
export function missing() {
  const st = useStore.getState();
  return buildScheme(st.draft, st.catalog ?? EMPTY).blockers;
}

/** Shared tool handler for both providers. Returns the JSON result sent back to the model. */
export async function runTool(name: string, args: any, onSave: (() => Promise<string>) | null): Promise<Record<string, unknown>> {
  const st = useStore.getState();
  try {
    if (name === 'update_scheme') {
      st.setDraft(args?.fields || {});
      return { ok: true, missing: missing() };
    }
    if (name === 'save_scheme') {
      const miss = missing();
      if (miss.length) return { ok: false, missing: miss };
      return { ok: true, id: await onSave?.() };
    }
    return { ok: false, error: 'unknown tool' };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
