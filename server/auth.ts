// Auth in the DSA-Web style: scrypt passwords + HttpOnly session cookie.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { cloudPush } from './cloud.js';
import type { Request, Response, NextFunction, Router } from 'express';
import express from 'express';

const USERS = 'data/users.json';
const SESSIONS = 'data/sessions.json';
const COOKIE = 'ov_session';
const TTL_MS = 7 * 24 * 3600_000;
const DEMO = { username: 'demo', name: 'Rajesh Patil', role: 'Owner' };
export const demoEnabled = () => process.env.DEMO_LOGIN !== 'false';

interface User { username: string; name: string; role: string; hash: string; salt: string }
interface Session { username: string; expires: number }

fs.mkdirSync('data', { recursive: true });
const load = <T>(f: string, d: T): T => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const save = (f: string, v: unknown) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v, null, 2)); fs.renameSync(f + '.tmp', f); cloudPush(f, JSON.stringify(v)); };

const hashPw = (pw: string, salt: string) => crypto.scryptSync(pw, salt, 64).toString('hex');

let users: User[] = load(USERS, []);
let sessions: Record<string, Session> = load(SESSIONS, {});

// Seed an admin from env on first run (ADMIN_USER / ADMIN_PASSWORD).
if (!users.length && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) {
  const salt = crypto.randomBytes(16).toString('hex');
  users.push({ username: process.env.ADMIN_USER, name: 'Admin', role: 'Owner', salt, hash: hashPw(process.env.ADMIN_PASSWORD, salt) });
  save(USERS, users);
}

function checkPw(u: User, pw: string) {
  const a = Buffer.from(hashPw(pw, u.salt), 'hex');
  const b = Buffer.from(u.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Cookie first, then Bearer (mobile app / embedded browsers that drop cookies). */
function tokens(req: Request): string[] {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
  const auth = req.headers.authorization;
  // EventSource and <img>/<iframe> cannot send headers: the live-updates stream and scheme documents may carry the token in the URL.
  const q = (req.originalUrl.startsWith('/api/events') || req.originalUrl.startsWith('/api/docs/')) && typeof req.query.t === 'string' ? req.query.t : undefined;
  return [m?.[1], auth?.startsWith('Bearer ') ? auth.slice(7) : undefined, q].filter((t): t is string => !!t);
}

function cookieToken(req: Request) {
  return tokens(req).find(t => sessions[t] && sessions[t].expires > Date.now()) ?? null;
}

function startSession(req: Request, res: Response, username: string) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  for (const [k, s] of Object.entries(sessions)) if (s.expires < now) delete sessions[k];
  sessions[token] = { username, expires: now + TTL_MS };
  save(SESSIONS, sessions);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${TTL_MS / 1000}${req.secure ? '; Secure' : ''}`);
  return token;
}

function userFor(username: string) {
  if (username === DEMO.username && demoEnabled()) return DEMO;
  const u = users.find(x => x.username === username);
  return u ? { username: u.username, name: u.name, role: u.role } : null;
}

export function currentUser(req: Request) {
  const t = cookieToken(req);
  const s = t ? sessions[t] : null;
  if (!s || s.expires < Date.now()) return null;
  return userFor(s.username);
}

/** 401 for every /api route except /api/auth/*. */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/auth/')) return next();
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Not signed in' });
  (req as any).user = u;
  next();
}

// Tiny brute-force guard: 10 failed tries per IP per 15 min.
const fails = new Map<string, { n: number; until: number }>();

export function authRoutes(): Router {
  const r = express.Router();

  r.get('/config', (_req, res) => res.json({ demo: demoEnabled() }));
  r.get('/me', (req, res) => {
    const u = currentUser(req);
    u ? res.json(u) : res.status(401).json({ error: 'Not signed in' });
  });

  r.post('/login', (req, res) => {
    const ip = req.ip || 'x';
    const f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try later.' });
    const { username = '', password = '' } = req.body || {};
    const u = users.find(x => x.username.toLowerCase() === String(username).trim().toLowerCase());
    if (!u || !checkPw(u, String(password))) {
      fails.set(ip, { n: (f?.until ?? 0) > Date.now() ? f!.n + 1 : 1, until: Date.now() + 15 * 60_000 });
      return res.status(401).json({ error: 'Wrong username or password' });
    }
    fails.delete(ip);
    const token = startSession(req, res, u.username);
    res.json({ user: userFor(u.username), token });
  });

  r.post('/demo', (req, res) => {
    if (!demoEnabled()) return res.status(403).json({ error: 'Demo login is off' });
    const token = startSession(req, res, DEMO.username);
    res.json({ user: DEMO, token });
  });

  r.post('/logout', (req, res) => {
    const t = cookieToken(req);
    if (t && sessions[t]) { delete sessions[t]; save(SESSIONS, sessions); }
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  return r;
}
