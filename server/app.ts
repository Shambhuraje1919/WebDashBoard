import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { routes } from './routes.js';
import { seedDemo } from './data.js';
import { seedCatalog } from './catalogSeed.js';
import { changes } from './store.js';
import { createSession, availableProviders } from './voiceSession.js';
import { extractScheme } from './extract.js';
import { authRoutes, authMiddleware } from './auth.js';

const app = express();
app.set('trust proxy', 1); // behind Render's proxy: req.secure reflects HTTPS
app.use(express.json({ limit: '1mb' }));

app.use((_req, res, next) => {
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
    res.json({ ...(await createSession(String(req.query.provider || ''))), providers: availableProviders() });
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

// Voice conversation log from the browser: printed (shows in Render's Logs tab) and kept in data/voice-log.jsonl.
app.post('/api/voice/log', (req, res) => {
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 200) : [];
  const lines = events.map((e: unknown) => JSON.stringify(e).slice(0, 2000));
  for (const l of lines) console.log('[voice]', l);
  if (lines.length) fs.appendFile('data/voice-log.jsonl', lines.join('\n') + '\n', () => {});
  res.json({ ok: true });
});

app.use('/api', routes);

fs.mkdirSync('uploads', { recursive: true });
const upload = multer({ dest: 'uploads/', limits: { fileSize: 10 * 1024 * 1024 } });
app.post('/api/schemes/extract', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file required' });
  try {
    const fields = await extractScheme(req.file.path, req.file.originalname);
    res.json({ fields, document: { name: req.file.originalname, path: req.file.filename } });
  } catch (e: any) {
    res.status(422).json({ error: e.message });
  }
});

// Serve the built site when it exists (Render / production). In dev, Vite serves it on :5173.
if (fs.existsSync('dist/index.html')) {
  app.use(express.static('dist'));
  app.get('*', (_req, res) => res.sendFile(path.resolve('dist/index.html')));
}

seedDemo();
seedCatalog();

const PORT = Number(process.env.PORT || 3001);
app.listen(PORT, '0.0.0.0', () => console.log(`Server on port ${PORT}`));
