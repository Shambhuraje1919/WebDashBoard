import type { SchemeDraft } from '../domain/draft';
import type { Scheme, PO, Product, Price, Shop, Supplier, SchemeDoc } from '../domain/types';
import type { CatalogData } from './store';
import type { ShopData, Move, KhataEntry, ClaimPay, ShopInfo } from '../domain/shop';
import type { GallaData, GallaDay, GallaEntry } from '../domain/galla';
import type { Profile } from '../domain/profile';
import { voiceMode } from './voice/mode';

export interface WAStatus { state: 'off' | 'connecting' | 'qr' | 'open'; qr: string | null; me: string | null }
export interface StaffRow { username: string; name: string; created: string }
export interface User { username: string; name: string; role: string; onboarded?: boolean; beta?: boolean }

// Cookie is primary; the Bearer token is a fallback for embedded browsers (editor preview,
// mobile app WebView) that drop cookies. Server accepts either.
const TOKEN_KEY = 'ov_token';
export const getToken = () => sessionStorage.getItem(TOKEN_KEY);
const setToken = (t: string | null) => (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));

function req(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const t = getToken();
  if (t) headers.set('Authorization', `Bearer ${t}`);
  return fetch(url, { ...init, headers, credentials: 'same-origin' });
}

async function j<T>(r: Response): Promise<T> {
  const d = await r.json().catch(() => ({}));
  // Session expired anywhere → App shows Login (same as DSA-Web's client).
  if (r.status === 401 && !r.url.includes('/api/auth/')) window.dispatchEvent(new Event('unauthorized'));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d as T;
}

const post = (url: string, body?: object) =>
  req(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });

// A new sign-in starts onboarding from the top (no answers left over from another account).
const signedIn = (r: { user: User; token: string }) => { setToken(r.token); localStorage.removeItem('fd-onboard'); return r; };

export const auth = {
  config: () => req('/api/auth/config').then(r => j<{ demo: boolean; demo_until?: string; signup?: boolean; beta?: boolean }>(r)),
  beta: (name: string) => post('/api/auth/beta', { name }).then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  signup: (b: { name: string; username: string; password: string; code: string }) => post('/api/auth/signup', b).then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  onboarded: () => post('/api/auth/onboarded').then(r => j(r)),
  staff: () => req('/api/auth/staff').then(r => j<StaffRow[]>(r)),
  addStaff: (b: { name: string; username: string; password: string }) => post('/api/auth/staff', b).then(r => j<StaffRow[]>(r)),
  removeStaff: (username: string) => req(`/api/auth/staff/${encodeURIComponent(username)}`, { method: 'DELETE' }).then(r => j<StaffRow[]>(r)),
  me: () => req('/api/auth/me').then(r => j<User>(r)),
  login: (username: string, password: string) => post('/api/auth/login', { username, password }).then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  demo: () => post('/api/auth/demo').then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  logout: () => post('/api/auth/logout').then(r => j(r)).finally(() => setToken(null)),
};

export type SheetCell = { v: string | number | null; b?: boolean; num?: boolean; line?: 'thin' | 'double' };
export type SheetData = { name: string; sheet: string; widths: number[]; rows: SheetCell[][] };

export const api = {
  session: (provider?: 'openai' | 'gemini', resume?: string) =>
    post(`/api/voice/session?${new URLSearchParams({ ...(provider ? { provider } : {}), ...(resume ? { resume } : {}), ...(voiceMode.onboard ? { mode: 'onboard' } : {}) })}`).then(r => j<{ provider: 'openai' | 'gemini'; token: string; model: string; providers: ('openai' | 'gemini')[]; config?: Record<string, unknown> }>(r)),
  voiceLog: (events: unknown[]) => req('/api/voice/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }), keepalive: true }),
  voiceTurn: (contents: unknown[]) => post('/api/voice/turn', { contents, ...(voiceMode.onboard ? { mode: 'onboard' } : {}) }).then(r => j<{ parts: any[]; ms: number; usage?: { prompt: number; cached: number; out: number } }>(r)),
  catalog: () => req('/api/catalog').then(r => j<CatalogData>(r)),
  schemes: () => req('/api/schemes').then(r => j<Scheme[]>(r)),
  saveScheme: (draft: SchemeDraft, status: 'draft' | 'active', documents: SchemeDoc[]) =>
    post('/api/schemes', { draft, status, documents }).then(r => j<Scheme>(r)),
  setSchemeStatus: (id: string, status: 'draft' | 'active') =>
    req(`/api/schemes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).then(r => j<Scheme>(r)),
  patchScheme: (id: string, patch: { status?: 'draft' | 'active'; start_date?: string; end_date?: string; given_by?: string; given_by_kind?: 'company' | 'supplier' }) =>
    req(`/api/schemes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).then(r => j<Scheme>(r)),
  removeScheme: (id: string) => req(`/api/schemes/${id}`, { method: 'DELETE' }).then(r => j(r)),
  extract: async (file: File) => {
    const fd = new FormData();
    fd.append('file', await shrinkImage(file));
    return req('/api/schemes/extract', { method: 'POST', body: fd }).then(r => j<{ fields: SchemeDraft; document: SchemeDoc }>(r));
  },
  pos: () => req('/api/pos').then(r => j<PO[]>(r)),
  savePO: (po: Omit<PO, 'id'>, id?: string) =>
    (id ? req(`/api/pos/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(po) }) : post('/api/pos', po)).then(r => j<PO>(r)),
  removePO: (id: string) => req(`/api/pos/${id}`, { method: 'DELETE' }).then(r => j(r)),
  saveProduct: (p: Partial<Product>, id?: string) =>
    (id ? req(`/api/products/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }) : post('/api/products', p)).then(r => j<Product>(r)),
  removeProducts: (ids: string[]) => post('/api/products/delete-many', { ids }).then(r => j<{ removed: { at: number; row: object }[] }>(r)),
  restoreProducts: (removed: { at: number; row: object }[]) => post('/api/products/restore-many', { removed }).then(r => j(r)),
  removeProduct: (id: string) => req(`/api/products/${id}`, { method: 'DELETE' }).then(r => j(r)),
  savePrice: (p: Omit<Price, 'id'>) => req('/api/prices', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).then(r => j<Price>(r)),
  addNamed: (kind: 'shops' | 'suppliers', name: string) => post(`/api/${kind}`, { name }).then(r => j<Shop | Supplier>(r)),
  patchNamed: (kind: 'shops' | 'suppliers', id: string, patch: { name?: string; phone?: string }) =>
    req(`/api/${kind}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).then(r => j<Shop | Supplier>(r)),
  restore: (col: 'products' | 'schemes' | 'suppliers' | 'shops' | 'prices', row: object) => post(`/api/restore/${col}`, row).then(r => j(r)),
  wa: {
    status: () => req('/api/wa/status').then(r => j<WAStatus>(r)),
    connect: () => post('/api/wa/connect').then(r => j<WAStatus>(r)),
    logout: () => post('/api/wa/logout').then(r => j<WAStatus>(r)),
    tryChat: (text: string, as?: string) => post('/api/wa/try', { text, as }).then(r => j<{ reply: string }>(r)),
    sendPO: (supplier_id: string, file: File, text: string) => {
      const fd = new FormData();
      fd.append('supplier_id', supplier_id); fd.append('text', text); fd.append('file_name', file.name); fd.append('file', file);
      return req('/api/wa/send-po', { method: 'POST', body: fd }).then(r => j<{ ok: true; to: string }>(r));
    },
  },
  uploads: () => req('/api/uploads/log').then(r => j<UploadRow[]>(r)),
  profile: {
    get: () => req('/api/profile').then(r => j<Profile>(r)),
    set: (p: Partial<Omit<Profile, 'orb'>> & { orb?: Partial<Profile['orb']> }) =>
      req('/api/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).then(r => j<Profile>(r)),
  },
  galla: {
    get: (date: string) => req(`/api/galla?date=${date}`).then(r => j<GallaData>(r)),
    add: (date: string, rows: { head: number; text: string; amount_paise: number }[]) => post('/api/galla/entry', { date, rows }).then(r => j<{ rows: GallaEntry[] }>(r)),
    del: (id: string) => req(`/api/galla/entry/${id}`, { method: 'DELETE' }).then(r => j(r)),
    day: (date: string, p: Partial<Omit<GallaDay, 'id' | 'opening_paise' | 'counted_paise' | 'coins_paise' | 'notes'>> & { notes?: Record<string, number> | null; opening_paise?: number | null; counted_paise?: number | null; coins_paise?: number | null; closed?: boolean }) => post('/api/galla/day', { date, ...p }).then(r => j<GallaData>(r)),
    /** Download the day's Excel (signed-in fetch, then save). */
    sheet: (date: string) => req(`/api/galla/sheet?date=${date}`).then(r => j<SheetData>(r)),
    async xlsxBlob(date: string) {
      const r = await req(`/api/galla/xlsx?date=${date}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.blob();
    },
    async xlsx(date: string) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await api.galla.xlsxBlob(date)); a.download = `cash-book-${date}.xlsx`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  },
  shop: {
    get: () => req('/api/shop').then(r => j<ShopData>(r)),
    addMoves: (rows: Partial<Move>[]) => post('/api/shop/moves', { rows }).then(r => j<{ rows: Move[] }>(r)),
    delMoves: (ids: string[]) => post('/api/shop/moves/delete', { ids }).then(r => j(r)),
    receivePO: (id: string) => post(`/api/shop/receive-po/${id}`).then(r => j<{ rows: Move[] }>(r)),
    addKhata: (e: Partial<KhataEntry>) => post('/api/shop/khata', e).then(r => j<KhataEntry>(r)),
    khataPhone: (name: string, phone: string) => post('/api/shop/khata/phone', { name, phone }).then(r => j<{ before: { id: string; phone: string }[] }>(r)),
    delKhata: (id: string) => req(`/api/shop/khata/${id}`, { method: 'DELETE' }).then(r => j(r)),
    addClaim: (c: Partial<ClaimPay>) => post('/api/shop/claims', c).then(r => j<ClaimPay>(r)),
    delClaim: (id: string) => req(`/api/shop/claims/${id}`, { method: 'DELETE' }).then(r => j(r)),
    setInfo: (p: Partial<ShopInfo>) => req('/api/shop/info', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).then(r => j<ShopInfo>(r)),
    remind: (phone: string, text: string) => post('/api/shop/remind', { phone, text }).then(r => j(r)),
  },
  removeNamed: (kind: 'shops' | 'suppliers', id: string) => req(`/api/${kind}/${id}`, { method: 'DELETE' }).then(r => j(r)),
};

/** Reload catalogue + schemes into the store. */
export async function refreshData() {
  const { useStore } = await import('./store');
  const [c, s] = await Promise.all([api.catalog(), api.schemes()]);
  useStore.getState().setCatalog(c);
  useStore.getState().setSchemes(s);
}

/** Reload owner profile (name, language, orb look). */
export async function refreshProfile() {
  const { useStore } = await import('./store');
  useStore.setState({ profile: await api.profile.get() });
}
// A ready voice token carries the old language / voice: drop it whenever the profile changes.
void import('./store').then(({ useStore }) => useStore.subscribe((s, prev) => {
  if (s.profile !== prev.profile) void import('./realtime').then(({ rt }) => rt.forgetToken());
}));

/** Reload the shop book (stock, udhaar, scheme money) into the store. */
export async function refreshGalla(date?: string) {
  const { useStore } = await import('./store');
  const d = date ?? useStore.getState().gallaDate;
  const g = await api.galla.get(d);
  if (useStore.getState().gallaDate === d) useStore.setState({ galla: g });
  return g;
}

export async function refreshShop() {
  const { useStore } = await import('./store');
  useStore.setState({ shop: await api.shop.get() });
}

/** Phone photos can be 10-20 MB: shrink to max 2400 px JPEG (plenty to read a letter) before upload. PDFs and small files go as they are. */
async function shrinkImage(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5 * 1024 * 1024) return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2400 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    img.close();
    const blob = await new Promise<Blob | null>(r => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; } // HEIC etc.: the browser can't decode it, send as is
}

/** One upload in the history (Settings > Uploads). */
export interface UploadRow { id: string; at: string; user: string; ip: string; device: string; kind: 'scheme' | 'po-pdf'; file: string; kb: number; ok: boolean; note?: string }
