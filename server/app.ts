import { cloudPush } from './cloud.js';
import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { routes } from './routes.js';
import { shopRoutes } from './shop.js';
import { gallaRoutes } from './galla.js';
import { seedDemo } from './data.js';
import { seedCatalog } from './catalogSeed.js';
import { changes } from './store.js';
import { createSession, availableProviders } from './voiceSession.js';
import { extractScheme } from './extract.js';
import { keepDoc, docFile, cleanUploads } from './docs.js';
import { waStatus, waConnect, waLogout, waSendDocument, waResume, setIncoming } from './whatsapp.js';
import { handleWhatsApp, tryChat, whoIs, gemini } from './waAgent.js';
import { textInstructions, geminiTools, HEARD, onboardInstructions, FILL_PROFILE } from './voiceConfig.js';
import { promptCache, dropCache } from './promptCache.js';
import { logUpload, uploadLog } from './uploadLog.js';
import { suppliers } from './data.js';
import { authRoutes, authMiddleware } from './auth.js';

const app = express();
app.set('trust proxy', 1); // behind Render's proxy: req.secure reflects HTTPS
// The mobile app (freedive-mobile) runs on its own address and signs in with a Bearer token (no cookies).
// Allowed: the dev app on port 5174, the app on Vercel, and any address in MOBILE_ORIGINS (comma separated).
const MOBILE_ORIGINS = new Set(['https://freedive-mobile.vercel.app',
  ...(process.env.MOBILE_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
app.use((req, res, next) => {
  const o = req.headers.origin;
  if (o && (MOBILE_ORIGINS.has(o) || /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+):5174$/.test(o))) {
    res.set({ 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE',
      'Access-Control-Max-Age': '7200' }); // browser skips the pre-check for 2 h: ~0.3 s saved on every voice turn
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
  }
  next();
});
// Voice turns may carry a short audio clip (mobile app): a bigger limit for that one route only.
const bigJson = express.json({ limit: '4mb' }), json = express.json({ limit: '1mb' });
app.use((req, res, next) => (req.path === '/api/voice/turn' ? bigJson : json)(req, res, next));

// The 3D avatar page (/avatar/vrm.html) runs its own inline scripts and is shown in our own iframe:
// its own, looser rule, only for that folder. The rest of the site stays strict.
const AVATAR_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'self'";
// The model is 12 MB; its gzip copy is 5 MB. Browsers unpack it themselves.
app.get('/avatar/spirit.vrm', (req, res, next) => {
  const gz = path.resolve(fs.existsSync('dist/avatar') ? 'dist/avatar/spirit.vrm.gz' : 'public/avatar/spirit.vrm.gz');
  if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) || !fs.existsSync(gz)) return next();
  res.setHeader('Content-Security-Policy', AVATAR_CSP);
  res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(gz);
});
app.use((req, res, next) => {
  if (req.path.startsWith('/avatar/')) { res.setHeader('Content-Security-Policy', AVATAR_CSP); res.setHeader('X-Content-Type-Options', 'nosniff'); return next(); }
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; connect-src 'self' https://api.openai.com https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com; media-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

app.use('/api/auth', authRoutes());
app.use('/api', authMiddleware);

// Short-lived token; the browser then talks to OpenAI (WebRTC) or Gemini Live (WebSocket) directly.
// ?provider=openai|gemini forces one (used for client-side fallback); default prefers OpenAI.
app.post('/api/voice/session', async (req, res) => {
  try {
    // resume = Gemini session handle (opaque, from Google): only well-formed ones pass.
    const resume = typeof req.query.resume === 'string' && /^[\w\-+/=.:]{8,512}$/.test(req.query.resume) ? req.query.resume : undefined;
    res.json({ ...(await createSession(String(req.query.provider || ''), resume, req.query.mode === 'onboard' ? 'onboard' : 'app')), providers: availableProviders() });
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

// Text mode: the phone turns speech into text; this sends the conversation to Gemini (text in, text or tool calls out).
// The key stays here; tools run in the browser exactly as in Live voice. Body: { contents } (Gemini format).
app.post('/api/voice/turn', async (req, res) => {
  const contents = Array.isArray(req.body?.contents) ? req.body.contents.slice(-40) : [];
  if (!contents.length) return res.status(400).json({ error: 'contents required' });
  // A staff login speaks: she greets them by their own name and knows owner decisions are not theirs.
  // Sent as the first message (not in the system prompt) so the cached prompt stays the same for everyone.
  const me = (req as any).user;
  if (me?.role === 'Staff') contents.unshift({ role: 'user', parts: [{ text: `(Context, not spoken: the person talking is ${me.name}, a STAFF member of this shop, not the owner. Call them "${me.name} ji", never by the owner's name. Staff can do sales, stock counts, deliveries received, udhaar and the galla cash book, and look up products and schemes; prices, costs, suppliers, registers, scheme money, license, reports, settings, POs, WhatsApp and staff are owner-only: say "Ye sirf maalik kar sakte hain.")` }] }, { role: 'model', parts: [{ text: 'Theek hai.' }] });
  // Audio only as short clips of the owner speaking (wav/webm/ogg/mp4).
  const audioOk = contents.every((c: any) => (c?.parts ?? []).every((p: any) => !p?.inlineData || /^audio\/(wav|webm|ogg|mp4|mpeg)/.test(p.inlineData.mimeType ?? '')));
  if (!audioOk) return res.status(400).json({ error: 'only audio clips allowed' });
  try {
    const t0 = Date.now();
    const model = process.env.TEXT_MODEL || process.env.WA_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    const onboard = req.body?.mode === 'onboard'; // new owner setup: short prompt, one tool, no cache
    const system = onboard ? onboardInstructions(true) : textInstructions();
    const tools = onboard ? [{ functionDeclarations: [HEARD, FILL_PROFILE] }] : geminiTools(HEARD);
    const generationConfig = { temperature: 0.2, thinkingConfig: { thinkingLevel: 'minimal' } };
    // Instructions + tools from the explicit cache (always the cheap rate); the normal request if caching fails.
    const cache = onboard ? null : await promptCache(model, system, tools);
    let d: any, via = 'full';
    if (cache) {
      try { d = await gemini({ cachedContent: cache, contents, generationConfig }, model); via = 'cache'; }
      catch (e) { dropCache(cache); console.warn('[cache] call failed, sending in full:', (e as Error).message); }
    }
    d ??= await gemini({ systemInstruction: { parts: [{ text: system }] }, contents, tools, generationConfig }, model);
    const u = d?.usageMetadata ?? {};
    // Token counts per call, for real cost numbers (prompt includes cached tokens).
    res.json({ parts: d?.candidates?.[0]?.content?.parts ?? [], ms: Date.now() - t0,
      usage: { via, prompt: u.promptTokenCount ?? 0, cached: u.cachedContentTokenCount ?? 0, out: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) } });
  } catch (e: any) {
    res.status(502).json({ error: e.message });
  }
});

// Live updates (Server-Sent Events): every data change is pushed to every open screen at once,
// so schemes, catalogue, prices and POs stay in sync across devices without reloading.
app.get('/api/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 2000\n\n');
  const on = (name: string) => res.write(`data: ${name}\n\n`);
  changes.on('change', on);
  const ping = setInterval(() => res.write(': ping\n\n'), 20_000); // keeps proxies (Render) from closing it
  req.on('close', () => { clearInterval(ping); changes.off('change', on); });
});

// Render's disk is wiped on every deploy: the last 500 voice-log lines also go to the cloud (as one document,
// at most every 20 s) and come back at start, so a conversation before a deploy can still be read.
const LOG_TAIL = 'data/voice-log-tail.json';
let tailTimer: NodeJS.Timeout | null = null;
function keepVoiceLog() {
  tailTimer ??= setTimeout(() => {
    tailTimer = null;
    fs.readFile('data/voice-log.jsonl', 'utf8', (err, txt) => {
      if (err) return;
      const rows = txt.split('\n').filter(Boolean).slice(-500);
      const json = JSON.stringify(rows);
      fs.writeFile(LOG_TAIL, json, () => cloudPush(LOG_TAIL, json));
    });
  }, 20_000);
}
if (!fs.existsSync('data/voice-log.jsonl') && fs.existsSync(LOG_TAIL)) {
  try { const rows: string[] = JSON.parse(fs.readFileSync(LOG_TAIL, 'utf8')); fs.writeFileSync('data/voice-log.jsonl', rows.join('\n') + (rows.length ? '\n' : '')); } catch { /* bad tail: start fresh */ }
}

// Voice conversation log from the browser: printed (shows in Render's Logs tab) and kept in data/voice-log.jsonl.
app.post('/api/voice/log', (req, res) => {
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 200) : [];
  const lines = events.map((e: unknown) => JSON.stringify(e).slice(0, 2000));
  for (const l of lines) console.log('[voice]', l);
  if (lines.length) fs.appendFile('data/voice-log.jsonl', lines.join('\n') + '\n', () => { keepVoiceLog(); });
  res.json({ ok: true });
});
// Read it back (signed in): newest last. ?last=200 (max 2000), ?call=<id> for one conversation, ?q=<text> to filter.
// Reads only the file's tail, so a big log stays cheap.
app.get('/api/voice/log', async (req, res) => {
  const last = Math.min(2000, Math.max(1, Number(req.query.last) || 200));
  const call = String(req.query.call ?? ''), q = String(req.query.q ?? '').toLowerCase();
  try {
    const fh = await fs.promises.open('data/voice-log.jsonl', 'r');
    try {
      const { size } = await fh.stat(), len = Math.min(size, 4 * 1024 * 1024);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, size - len);
      let rows = buf.toString('utf8').split('\n').slice(len < size ? 1 : 0).filter(Boolean); // first line may be cut
      if (call) rows = rows.filter(l => l.includes(`"call":"${call}"`));
      if (q) rows = rows.filter(l => l.toLowerCase().includes(q));
      res.json({ rows: rows.slice(-last).map(l => { try { return JSON.parse(l); } catch { return { raw: l }; } }) });
    } finally { await fh.close(); }
  } catch (e: any) {
    if (e.code === 'ENOENT') return res.json({ rows: [] });
    res.status(500).json({ error: e.message });
  }
});

app.use('/api/shop', shopRoutes());
app.use('/api/galla', gallaRoutes());
app.use('/api', routes);

fs.mkdirSync('uploads', { recursive: true });
const upload = multer({ dest: 'uploads/', limits: { fileSize: 15 * 1024 * 1024 } });
app.post('/api/schemes/extract', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file required' });
  try {
    const { fields, box } = await extractScheme(req.file.path, req.file.originalname);
    const kept = await keepDoc(req.file.path, req.file.originalname, req.file.mimetype, box);
    logUpload(req, 'scheme', true, { note: [fields?.name, fields?.given_by].filter(Boolean).join(' · ') || undefined });
    res.json({ fields, document: { name: req.file.originalname, ...kept } });
  } catch (e: any) {
    fs.rmSync(req.file.path, { force: true });
    logUpload(req, 'scheme', false, { note: e.message });
    res.status(422).json({ error: e.message });
  }
});
// Upload history (newest first): Settings > Uploads.
app.get('/api/uploads/log', (_req, res) => res.json(uploadLog.all().slice(-200).reverse()));
// Scheme letters / photos, only for signed-in users (this route is behind the /api auth check).
app.get('/api/docs/:name', (req, res) => {
  const f = docFile(req.params.name);
  if (!f) return res.status(404).json({ error: 'not found' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(f);
});
cleanUploads();
setInterval(() => cleanUploads(), 86_400_000).unref();

// ---------- WhatsApp (Baileys) ----------
setIncoming(handleWhatsApp, phone => !!whoIs(phone)); // WhatsApp AI: allowed numbers chat with FreeDive
app.post('/api/wa/try', async (req, res) => {
  const text = String(req.body?.text ?? '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ error: 'text needed' });
  try { res.json({ reply: await tryChat(text, req.body?.as ? String(req.body.as) : undefined) }); }
  catch (e) { res.status(502).json({ error: (e as Error).message }); }
});
app.get('/api/wa/status', (_req, res) => res.json(waStatus()));
app.post('/api/wa/connect', async (_req, res) => {
  try { await waConnect(); for (let i = 0; i < 30 && waStatus().state === 'connecting'; i++) await new Promise(r => setTimeout(r, 200)); res.json(waStatus()); }
  catch (e: any) { res.status(500).json({ error: e.message }); }
});
app.post('/api/wa/logout', async (_req, res) => { await waLogout(); res.json(waStatus()); });
// Only to a saved supplier's number (looked up here, never taken from the request).
app.post('/api/wa/send-po', upload.single('file'), async (req, res) => {
  try {
    const sup = suppliers.get(String(req.body?.supplier_id ?? ''));
    if (!sup) return res.status(400).json({ error: 'supplier nahi mila' });
    const phone = String((sup as { phone?: string }).phone ?? '').replace(/\D/g, '');
    if (phone.length < 10) return res.status(400).json({ error: 'no_phone' });
    if (!req.file) return res.status(400).json({ error: 'PDF missing' });
    const pdf = fs.readFileSync(req.file.path);
    fs.rmSync(req.file.path, { force: true });
    await waSendDocument(phone, pdf, String(req.body.file_name || 'PO.pdf'), String(req.body.text ?? '').slice(0, 3000));
    logUpload(req, 'po-pdf', true, { file: String(req.body.file_name || 'PO.pdf'), bytes: pdf.length, note: `WhatsApp to ${sup.name}` });
    res.json({ ok: true, to: sup.name });
  } catch (e: any) { res.status(502).json({ error: e.message }); }
});

// Unknown API address: a clear 404, not the website page.
app.use('/api', (req, res) => res.status(404).json({ error: `No such API: ${req.method} ${req.originalUrl.split('?')[0]}` }));

// Serve the built site when it exists (Render / production). In dev, Vite serves it on :5173.
if (fs.existsSync('dist/index.html')) {
  app.use(express.static('dist'));
  app.get('*', (_req, res) => res.sendFile(path.resolve('dist/index.html')));
}

seedDemo();
seedCatalog();
waResume();

const PORT = Number(process.env.PORT || 3001);
// Upload errors (file over 15 MB etc.): a clear answer instead of a stack trace.
app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    logUpload(_req, _req.path.includes('send-po') ? 'po-pdf' : 'scheme', false, { file: '(not received)', note: err.code });
    return res.status(413).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File bahut badi hai (15 MB se zyada). Chhoti photo ya PDF bhejiye.' : err.message });
  }
  next(err);
});

app.listen(PORT, '0.0.0.0', () => console.log(`Server on port ${PORT}`));
