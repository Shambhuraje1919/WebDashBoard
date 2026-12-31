import { create } from 'zustand';
import type { SchemeDraft, Catalog } from '../domain/draft';
import type { Scheme, POLine, PO, SchemeDoc } from '../domain/types';
import type { Settings } from '../domain/settings';
import type { ShopData } from '../domain/shop';
import type { GallaData, Head } from '../domain/galla';
import { DEFAULT_PROFILE, type Profile } from '../domain/profile';

export type VoiceState = 'off' | 'connecting' | 'idle' | 'listening' | 'thinking' | 'speaking' | 'error';
export interface Line { who: 'you' | 'ai'; text: string; partial?: boolean } // partial: words still being spoken (staff text voice)
export type CatalogData = Catalog & { settings: Settings; targets: Record<string, number> };
export type Screen = 'create' | 'schemes' | 'po' | 'catalog' | 'shop' | 'galla' | 'settings';
export type SettingsTab = 'Profile' | 'WhatsApp' | 'Orb' | 'Bhasha' | 'Uploads' | 'Staff';
export type ShopTab = 'Aaj' | 'Stock' | 'Udhaar' | 'Scheme paisa' | 'Register' | 'License';

/** The PO being written. Kept here (not in the page) so voice can fill it from anywhere. */
export interface PODraft {
  editing: string | null;
  shop: string;
  supplier: string;
  date: string;
  lines: POLine[];
  texts: Record<string, string>; // what is typed in each product box
}
let seq = 1;
export const newLine = (): POLine => ({ key: String(seq++), product_id: '', case_size: 0, cases: 0, loose: 0, chosen_scheme_id: null });
export const today = () => new Date().toISOString().slice(0, 10);
export const emptyPO = (): PODraft => ({ editing: null, shop: '', supplier: '', date: today(), lines: [newLine()], texts: {} });

/** A saved PO waiting for the owner's tap on "WhatsApp pe bhejo" (browsers need a tap to share). */
export interface ShareReq { po: PO; names: { shop: string; supplier: string }; phone?: string; text: string }

interface S {
  share: ShareReq | null;
  camera: 'off' | 'on' | 'reading';
  waOpen: boolean; // WhatsApp connect window
  role: string; // signed-in user's role: Owner or Staff ('' until known)
  catalogTab: 'Products' | 'Prices' | 'Branches' | 'Suppliers';
  shop: ShopData | null; // stock, udhaar, scheme money (Dukaan page)
  profile: Profile; // owner name, language, orb look (Settings)
  settingsTab: SettingsTab;
  shopTab: ShopTab;
  galla: GallaData | null; // the day's cash book (Galla page)
  gallaDate: string; // YYYY-MM-DD shown on the Galla page
  gallaHead: Head | null; // the statement line whose entries show below it (none until tapped / asked)
  gallaPreview: boolean; // the clean read-only page (menu → Preview page)
  gallaCount: boolean; // the note count shows (tap the cash row, or count by voice)
  registerDate: string | null;
  screen: Screen;
  go: (s: Screen) => void;
  po: PODraft;
  setPO: (p: Partial<PODraft> | ((p: PODraft) => Partial<PODraft>)) => void;
  schemeQuery: string; // voice asks the Schemes page to show one scheme
  activity: string | null; // what the voice is doing right now (orb label), e.g. "PO bana raha hai"
  poSavedTick: number; // bumped when a PO is saved elsewhere (voice) so the list reloads
  bumpPOSaved: () => void;
  draft: SchemeDraft;
  flash: Record<string, number>; // field -> last update time (highlight)
  documents: SchemeDoc[];
  viewDoc: SchemeDoc | null; // letter viewer
  call: { name: string; phone?: string } | null; // call / chat a supplier or shop
  voice: VoiceState;
  latencyMs: number | null;
  lines: Line[];
  error: string | null;
  catalog: CatalogData | null;
  schemes: Scheme[];
  setDraft: (f: SchemeDraft) => void;
  reset: () => void;
  addDoc: (d: SchemeDoc) => void;
  setVoice: (v: VoiceState) => void;
  setLatency: (ms: number) => void;
  addLine: (l: Line) => void;
  setError: (e: string | null) => void;
  setCatalog: (c: CatalogData) => void;
  setSchemes: (s: Scheme[]) => void;
}

const SCREENS: Screen[] = ['create', 'schemes', 'po', 'catalog', 'shop', 'galla', 'settings'];
const savedScreen = sessionStorage.getItem('screen') as Screen;

export const useStore = create<S>(set => ({
  screen: SCREENS.includes(savedScreen) ? savedScreen : 'create',
  go: screen => { sessionStorage.setItem('screen', screen); set({ screen }); },
  po: emptyPO(),
  setPO: p => set(s => ({ po: { ...s.po, ...(typeof p === 'function' ? p(s.po) : p) } })),
  share: null,
  camera: 'off',
  waOpen: false,
  viewDoc: null,
  call: null,
  catalogTab: 'Products',
  role: '',
  shop: null,
  profile: DEFAULT_PROFILE,
  settingsTab: 'Profile',
  shopTab: 'Aaj',
  galla: null,
  gallaDate: new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10),
  gallaHead: null,
  gallaPreview: false,
  gallaCount: false,
  registerDate: null,
  schemeQuery: '',
  activity: null,
  poSavedTick: 0,
  bumpPOSaved: () => set(s => ({ poSavedTick: s.poSavedTick + 1 })),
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
