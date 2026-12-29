// Explicit context cache for the mobile app's voice route: the instructions + tool list (~9k tokens) are uploaded to
// Gemini once and every call refers to them, so they are always billed at the cached rate (10x cheaper) instead of
// only when Gemini's automatic cache happens to hit. Same prompt, same tools: the model behaves exactly the same.
// Storage is billed per hour while the cache lives: short TTL, extended while calls keep coming.
import crypto from 'node:crypto';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const TTL_S = 900;          // 15 min; extended on use
const EXTEND_BELOW_MS = 10 * 60_000;
const key = () => process.env.GEMINI_API_KEY || '';
const headers = () => ({ 'x-goog-api-key': key(), 'Content-Type': 'application/json' });

type Entry = { name: string; expires: number; extending?: boolean };
const caches = new Map<string, Entry>();
const creating = new Map<string, Promise<Entry | null>>();
// After a failed create (e.g. free-tier key: explicit caching quota is 0), don't retry on every call: it would add a
// wasted round trip to each turn. Try again after 30 min (picks it up once the key is on a paid plan).
let offUntil = 0;

/** Name of a live cache for this model + system text + tools, creating it if needed. null = use the normal path. */
export async function promptCache(model: string, system: string, tools: unknown): Promise<string | null> {
  const id = crypto.createHash('sha1').update(model + '\n' + system + '\n' + JSON.stringify(tools)).digest('hex');
  const now = Date.now();
  if (now < offUntil) return null;
  const hit = caches.get(id);
  if (hit && hit.expires - now > 60_000) {
    if (hit.expires - now < EXTEND_BELOW_MS && !hit.extending) extend(hit);
    return hit.name;
  }
  if (hit) caches.delete(id);
  let p = creating.get(id);
  if (!p) {
    p = create(model, system, tools).finally(() => creating.delete(id));
    creating.set(id, p);
  }
  const e = await p;
  if (e) caches.set(id, e); else offUntil = Date.now() + 30 * 60_000;
  return e?.name ?? null;
}

/** A cache name Gemini no longer knows (expired early, deleted): forget it so the next call makes a new one. */
export function dropCache(name: string) {
  for (const [id, e] of caches) if (e.name === name) caches.delete(id);
}

async function create(model: string, system: string, tools: unknown): Promise<Entry | null> {
  try {
    const r = await fetch(`${API}/cachedContents`, { method: 'POST', headers: headers(), body: JSON.stringify({
      model: `models/${model}`, systemInstruction: { parts: [{ text: system }] }, tools, ttl: `${TTL_S}s`, displayName: 'freedive-voice' }) });
    const d = await r.json();
    if (!r.ok || !d.name) { console.warn('[cache] create failed:', d?.error?.message ?? r.status); return null; }
    return { name: d.name, expires: Date.now() + TTL_S * 1000 };
  } catch (e) {
    console.warn('[cache] create failed:', (e as Error).message);
    return null;
  }
}

function extend(e: Entry) {
  e.extending = true;
  fetch(`${API}/${e.name}?updateMask=ttl`, { method: 'PATCH', headers: headers(), body: JSON.stringify({ ttl: `${TTL_S}s` }) })
    .then(r => { if (r.ok) e.expires = Date.now() + TTL_S * 1000; })
    .catch(() => {})
    .finally(() => { e.extending = false; });
}
