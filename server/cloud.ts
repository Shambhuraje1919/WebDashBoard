// Supabase as the main copy of the shop's data, so nothing is lost when the server restarts or redeploys.
// The app keeps working on the files in data/ (fast, unchanged code); this file mirrors them:
//   boot  → pull every document from Supabase into data/ (first run: upload what data/ already has)
//   save  → push the changed document to Supabase within ~0.5 s
// Scheme documents (photos / PDFs in uploads/) go to the private Storage bucket "docs".
// Off when SUPABASE_URL / SUPABASE_SERVICE_KEY are not set: then it is the plain file store, as before.
import fs from 'node:fs';
import path from 'node:path';

const URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SERVICE_KEY || '';
const SHOP = process.env.SHOP_ID || 'default';
const BUCKET = 'docs';
// The real shop keeps its files at the bucket root; any other copy (SHOP_ID=dev...) in its own folder, so a cleanup there never deletes the shop's files.
const DIR = SHOP === 'default' ? '' : `${SHOP}/`;
const DATA = 'data', UPLOADS = 'uploads';
export const cloudOn = !!(URL && KEY);

// Pushes start only after a good pull: a server that never read Supabase must never overwrite it with stale files.
let ready = false;
// New-style keys (sb_secret_...) go in apikey only; legacy service_role JWTs also as Bearer.
const h = (): Record<string, string> => KEY.startsWith('eyJ') ? { apikey: KEY, Authorization: `Bearer ${KEY}` } : { apikey: KEY };

async function call(url: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { ...h(), ...(init.headers as Record<string, string> ?? {}) } });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
  return r;
}

const docName = (file: string) => path.relative(DATA, file).replace(/\\/g, '/').replace(/\.json$/, '');
const localDocs = () => fs.readdirSync(DATA).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''));

/** Before the app loads: Supabase → data/ (and uploads/). Retries, then stops the server rather than run on stale data. */
export async function cloudPull() {
  if (!cloudOn) return;
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(UPLOADS, { recursive: true });
  for (let i = 1; ; i++) {
    try {
      const t0 = Date.now();
      const rows: { name: string; body: unknown }[] =
        await (await call(`${URL}/rest/v1/fd_docs?shop=eq.${SHOP}&select=name,body`)).json();
      const remote = new Set(rows.map(r => r.name));
      for (const r of rows) fs.writeFileSync(path.join(DATA, `${r.name}.json`), JSON.stringify(r.body, null, 2));
      // First run (or a new file type): upload what exists only here.
      const fresh = localDocs().filter(n => !remote.has(n));
      if (fresh.length) await upsert(fresh.map(n => ({ name: n, body: JSON.parse(fs.readFileSync(path.join(DATA, `${n}.json`), 'utf8')) })));
      const files = await pullDocs();
      ready = true;
      console.log(`[cloud] Supabase: ${rows.length} documents in, ${fresh.length} uploaded, ${files} files in (${Date.now() - t0} ms)`);
      return;
    } catch (e) {
      const msg = (e as Error).message;
      if (/fd_docs|PGRST205|42P01/.test(msg)) { console.error('[cloud] Table fd_docs is missing: run supabase/schema.sql in the Supabase SQL editor.'); process.exit(1); }
      if (i >= 5) { console.error('[cloud] Supabase not reachable, not starting on stale data:', msg); process.exit(1); }
      console.warn(`[cloud] pull failed (try ${i}/5):`, msg);
      await new Promise(r => setTimeout(r, 2000 * i));
    }
  }
}

async function upsert(rows: { name: string; body: unknown }[]) {
  await call(`${URL}/rest/v1/fd_docs?on_conflict=shop,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(rows.map(r => ({ shop: SHOP, name: r.name, body: r.body, updated_at: new Date().toISOString() }))),
  });
}

// ---- saves: batched, retried until they land ----
const pending = new Map<string, string>();
let timer: NodeJS.Timeout | null = null;

/** Called by the store after every file write. */
export function cloudPush(file: string, json: string) {
  if (!cloudOn || !ready) return;
  pending.set(docName(file), json);
  timer ??= setTimeout(flush, 400);
}

export async function flush() {
  timer = null;
  if (!pending.size) return;
  const batch = [...pending];
  pending.clear();
  try { await upsert(batch.map(([name, json]) => ({ name, body: JSON.parse(json) }))); }
  catch (e) {
    for (const [n, j] of batch) if (!pending.has(n)) pending.set(n, j); // newer save wins
    console.warn('[cloud] save failed, retrying:', (e as Error).message);
    timer ??= setTimeout(flush, 3000);
  }
}

// Render stops the old server on every deploy: send the last saves first.
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { flush().finally(() => process.exit(0)); });

// ---- scheme documents (Storage bucket) ----
async function pullDocs() {
  await call(`${URL}/storage/v1/bucket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) })
    .catch(e => { if (!/already exists|409|Duplicate/i.test((e as Error).message)) throw e; });
  const list: { name: string }[] = await (await call(`${URL}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: DIR, limit: 10000 }) })).json();
  const remote = new Set(list.filter(f => (f as { id?: string }).id).map(f => f.name)); // id null = a folder
  let n = 0;
  for (const f of remote) {
    const out = path.join(UPLOADS, f);
    if (fs.existsSync(out)) continue;
    // One unreadable file must not stop the shop: warn and go on (the data itself is already in).
    try { fs.writeFileSync(out, Buffer.from(await (await call(`${URL}/storage/v1/object/${BUCKET}/${DIR}${encodeURIComponent(f)}`)).arrayBuffer())); n++; }
    catch (e) { console.warn('[cloud] file not downloaded:', f, (e as Error).message.slice(0, 120)); }
  }
  // First run: upload documents the schemes point to that Storage does not have yet.
  const used = new Set<string>();
  try {
    for (const s of JSON.parse(fs.readFileSync(path.join(DATA, 'schemes.json'), 'utf8')))
      for (const d of s.documents ?? []) used.add(path.basename(d.path));
  } catch { /* no schemes yet */ }
  for (const f of used) if (!remote.has(f) && fs.existsSync(path.join(UPLOADS, f))) await putDoc(f);
  return n;
}

async function putDoc(name: string) {
  const ext = name.split('.').pop() ?? '';
  const type = ext === 'pdf' ? 'application/pdf' : ext === 'jpg' ? 'image/jpeg' : 'application/octet-stream';
  await call(`${URL}/storage/v1/object/${BUCKET}/${DIR}${encodeURIComponent(name)}`, {
    method: 'POST', headers: { 'Content-Type': type, 'x-upsert': 'true' }, body: fs.readFileSync(path.join(UPLOADS, name)) });
}

/** A kept scheme document: copy it to Storage (in the background, retried once). */
export function cloudDoc(name: string) {
  if (!cloudOn || !ready) return;
  putDoc(name).catch(() => setTimeout(() => putDoc(name).catch(e => console.warn('[cloud] doc upload failed:', name, e.message)), 5000));
}

/** Unused documents removed by the cleanup: remove them from Storage too. */
export function cloudDocGone(names: string[]) {
  if (!cloudOn || !ready || !names.length) return;
  call(`${URL}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: names.map(n => DIR + n) }) })
    .catch(e => console.warn('[cloud] doc delete failed:', e.message));
}
