import { create } from 'zustand';
import type { SchemeDraft, Catalog } from '../domain/draft';
import type { Scheme } from '../domain/types';
import type { Settings } from '../domain/settings';

export type VoiceState = 'off' | 'connecting' | 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
export interface Line { who: 'you' | 'ai'; text: string }
export type CatalogData = Catalog & { settings: Settings; targets: Record<string, number> };

interface S {
  draft: SchemeDraft;
  flash: Record<string, number>; // field -> last update time (highlight)
  documents: { name: string; path: string }[];
  voice: VoiceState;
  latencyMs: number | null;
  lines: Line[];
  error: string | null;
  catalog: CatalogData | null;
  schemes: Scheme[];
  setDraft: (f: SchemeDraft) => void;
  reset: () => void;
  addDoc: (d: { name: string; path: string }) => void;
  setVoice: (v: VoiceState) => void;
  setLatency: (ms: number) => void;
  addLine: (l: Line) => void;
  setError: (e: string | null) => void;
  setCatalog: (c: CatalogData) => void;
  setSchemes: (s: Scheme[]) => void;
}

export const useStore = create<S>(set => ({
  draft: {}, flash: {}, documents: [], voice: 'off', latencyMs: null, lines: [], error: null, catalog: null, schemes: [],
  setDraft: f => set(s => {
    const now = Date.now();
    const flash = { ...s.flash };
    const clean: SchemeDraft = {};
    for (const [k, v] of Object.entries(f)) {
      if (v === undefined) continue;
      (clean as any)[k] = v;
      flash[k] = now;
    }
    // Spoken product descriptions replace a manual pick.
    if (clean.products && !('product_ids' in f)) clean.product_ids = [];
    return { draft: { ...s.draft, ...clean }, flash };
  }),
  reset: () => set({ draft: {}, flash: {}, documents: [], lines: [] }),
  addDoc: d => set(s => ({ documents: [...s.documents, d] })),
  setVoice: voice => set({ voice }),
  setLatency: latencyMs => set({ latencyMs }),
  addLine: l => set(s => ({ lines: [...s.lines.slice(-20), l] })),
  setError: error => set({ error }),
  setCatalog: catalog => set({ catalog }),
  setSchemes: schemes => set({ schemes }),
}));
