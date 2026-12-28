import type { SchemeDraft } from '../domain/draft';
import type { Scheme, PO, Product, Price, Shop, Supplier } from '../domain/types';
import type { CatalogData } from './store';

export interface User { username: string; name: string; role: string }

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

const signedIn = (r: { user: User; token: string }) => { setToken(r.token); return r; };

export const auth = {
  config: () => req('/api/auth/config').then(r => j<{ demo: boolean }>(r)),
  me: () => req('/api/auth/me').then(r => j<User>(r)),
  login: (username: string, password: string) => post('/api/auth/login', { username, password }).then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  demo: () => post('/api/auth/demo').then(r => j<{ user: User; token: string }>(r)).then(signedIn),
  logout: () => post('/api/auth/logout').then(r => j(r)).finally(() => setToken(null)),
};

export const api = {
  session: (provider?: 'openai' | 'gemini') =>
    post(`/api/voice/session${provider ? `?provider=${provider}` : ''}`).then(r => j<{ provider: 'openai' | 'gemini'; token: string; model: string; providers: ('openai' | 'gemini')[]; config?: Record<string, unknown> }>(r)),
  voiceLog: (events: unknown[]) => req('/api/voice/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }), keepalive: true }),
  catalog: () => req('/api/catalog').then(r => j<CatalogData>(r)),
  schemes: () => req('/api/schemes').then(r => j<Scheme[]>(r)),
  saveScheme: (draft: SchemeDraft, status: 'draft' | 'active', documents: { name: string; path: string }[]) =>
    post('/api/schemes', { draft, status, documents }).then(r => j<Scheme>(r)),
  setSchemeStatus: (id: string, status: 'draft' | 'active') =>
    req(`/api/schemes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) }).then(r => j<Scheme>(r)),
  patchScheme: (id: string, patch: { status?: 'draft' | 'active'; start_date?: string; end_date?: string; given_by?: string; given_by_kind?: 'company' | 'supplier' }) =>
    req(`/api/schemes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).then(r => j<Scheme>(r)),
  removeScheme: (id: string) => req(`/api/schemes/${id}`, { method: 'DELETE' }).then(r => j(r)),
  extract: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return req('/api/schemes/extract', { method: 'POST', body: fd }).then(r => j<{ fields: SchemeDraft; document: { name: string; path: string } }>(r));
  },
  pos: () => req('/api/pos').then(r => j<PO[]>(r)),
  savePO: (po: Omit<PO, 'id'>, id?: string) =>
    (id ? req(`/api/pos/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(po) }) : post('/api/pos', po)).then(r => j<PO>(r)),
  removePO: (id: string) => req(`/api/pos/${id}`, { method: 'DELETE' }).then(r => j(r)),
  saveProduct: (p: Partial<Product>, id?: string) =>
    (id ? req(`/api/products/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }) : post('/api/products', p)).then(r => j<Product>(r)),
  removeProduct: (id: string) => req(`/api/products/${id}`, { method: 'DELETE' }).then(r => j(r)),
  savePrice: (p: Omit<Price, 'id'>) => req('/api/prices', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }).then(r => j<Price>(r)),
  addNamed: (kind: 'shops' | 'suppliers', name: string) => post(`/api/${kind}`, { name }).then(r => j<Shop | Supplier>(r)),
  patchNamed: (kind: 'shops' | 'suppliers', id: string, patch: { name?: string; phone?: string }) =>
    req(`/api/${kind}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) }).then(r => j<Shop | Supplier>(r)),
  restore: (col: 'products' | 'schemes' | 'suppliers' | 'shops' | 'prices', row: object) => post(`/api/restore/${col}`, row).then(r => j(r)),
  removeNamed: (kind: 'shops' | 'suppliers', id: string) => req(`/api/${kind}/${id}`, { method: 'DELETE' }).then(r => j(r)),
};

/** Reload catalogue + schemes into the store. */
export async function refreshData() {
  const { useStore } = await import('./store');
  const [c, s] = await Promise.all([api.catalog(), api.schemes()]);
  useStore.getState().setCatalog(c);
  useStore.getState().setSchemes(s);
}
