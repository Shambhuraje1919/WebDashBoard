// Auth in the DSA-Web style: scrypt passwords + HttpOnly session cookie.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { cloudPush } from './cloud.js';
import type { Request, Response, NextFunction, Router } from 'express';
import express from 'express';
import { iso } from '../src/domain/shop.js';
import { profile } from './data.js';
import { mergeProfile, type Profile } from '../src/domain/profile.js';

const USERS = 'data/users.json';
const SESSIONS = 'data/sessions.json';
const COOKIE = 'ov_session';
const TTL_MS = 7 * 24 * 3600_000;
const DEMO = { username: 'demo', name: 'Rajesh Patil', role: 'Owner' };
// Demo button works until this date (inclusive, India date), then hides itself; DEMO_UNTIL in env moves it.
export const demoUntil = () => (/^\d{4}-\d{2}-\d{2}$/.test(process.env.DEMO_UNTIL ?? '') ? process.env.DEMO_UNTIL! : '2027-01-13');
export const demoEnabled = () => process.env.DEMO_LOGIN !== 'false' && iso() <= demoUntil();

interface User { username: string; name: string; role: string; hash: string; salt: string; onboarded?: boolean; created?: string }
interface Session { username: string; expires: number; name?: string }

// Beta preview: try sign-up + onboarding as a new owner. Its shop details live only in memory, per session,
// so the real shop is never changed. Available while the demo is.
const BETA = 'beta';
const betaProfiles = new Map<string, Profile>();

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

function startSession(req: Request, res: Response, username: string, name?: string) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  for (const [k, s] of Object.entries(sessions)) if (s.expires < now) delete sessions[k];
  for (const k of betaProfiles.keys()) if (!sessions[k]) betaProfiles.delete(k);
  sessions[token] = { username, expires: now + TTL_MS, ...(name ? { name } : {}) };
  save(SESSIONS, sessions);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${TTL_MS / 1000}${req.secure ? '; Secure' : ''}`);
  return token;
}

function userFor(username: string, s?: Session) {
  if (username === DEMO.username && demoEnabled()) return { ...DEMO, onboarded: true };
  if (username === BETA && demoEnabled()) return { username: BETA, name: s?.name || 'Beta User', role: 'Owner', onboarded: false, beta: true };
  const u = users.find(x => x.username === username);
  return u ? { username: u.username, name: u.name, role: u.role, onboarded: u.onboarded !== false } : null;
}

export function currentUser(req: Request) {
  const t = cookieToken(req);
  const s = t ? sessions[t] : null;
  if (!s || s.expires < Date.now()) return null;
  return userFor(s.username, s);
}

/** The beta session's own shop details (null for everyone else): a fresh profile with the name typed at sign-up. */
export function betaProfile(req: Request): Profile | null {
  const t = cookieToken(req);
  const s = t ? sessions[t] : null;
  if (!t || !s || s.username !== BETA) return null;
  if (!betaProfiles.has(t)) betaProfiles.set(t, mergeProfile(profile.get(), { owner_name: s.name ?? '', shop_name: '', city: '', phone: '', whatsapp: '', email: '', photo: '',
    address: '', pincode: '', license_type: '', gstin: '', pan: '', upi: '' }));
  return betaProfiles.get(t)!;
}
export function setBetaProfile(req: Request, p: Profile) { const t = cookieToken(req); if (t) betaProfiles.set(t, p); }

// ---------- Staff: employees use the mobile app for daily work; owner decisions stay with the owner ----------
export const OWNER_ONLY = 'Ye sirf maalik kar sakte hain.';
// Changes a staff login may make (everything else that writes is owner-only): sales and stock moves,
// receiving a delivery, udhaar entries, and the mobile voice (not Gemini Live, the costly website voice).
const STAFF_WRITE = [/^\/voice\/turn$/, /^\/voice\/log$/, /^\/shop\/moves$/, /^\/shop\/receive-po\/[^/]+$/, /^\/shop\/khata$/, /^\/shop\/khata\/phone$/, /^\/galla\/(entry|entry\/[^/]+|day)$/];
// Private pages a staff login may not read.
const STAFF_NO_READ = [/^\/voice\/log$/, /^\/uploads\/log$/];
export const isStaff = (u: { role?: string } | null | undefined) => u?.role === 'Staff';
/** May this user call this /api path? (path without the /api prefix) */
export function staffMay(method: string, path: string) {
  return method === 'GET' || method === 'HEAD' ? !STAFF_NO_READ.some(r => r.test(path)) : STAFF_WRITE.some(r => r.test(path));
}

/** 401 for every /api route except /api/auth/*; 403 for owner-only work done by a staff login. */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.path.startsWith('/auth/')) return next();
  const u = currentUser(req);
  if (!u) return res.status(401).json({ error: 'Not signed in' });
  (req as any).user = u;
  if (isStaff(u) && !staffMay(req.method, req.path)) return res.status(403).json({ error: OWNER_ONLY, owner_only: true });
  next();
}

// Tiny brute-force guard: 10 failed tries per IP per 15 min.
const fails = new Map<string, { n: number; until: number }>();

export function authRoutes(): Router {
  const r = express.Router();

  // signup: only while the shop has no account yet, and only with the setup code (SIGNUP_CODE in env),
  // so a stranger who finds the site first cannot claim the shop.
  r.get('/config', (_req, res) => res.json({ demo: demoEnabled(), demo_until: demoUntil(), signup: !users.length && !!process.env.SIGNUP_CODE, beta: demoEnabled() }));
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

  // First account = the shop's Owner. Afterwards the owner adds staff (not open sign-up).
  r.post('/signup', (req, res) => {
    const ip = req.ip || 'x';
    const f = fails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) return res.status(429).json({ error: 'Bahut koshish ho gayi. Thodi der baad.' });
    if (users.length) return res.status(403).json({ error: 'Is dukaan ka account pehle se bana hai. Sign in kijiye.' });
    if (!process.env.SIGNUP_CODE) return res.status(403).json({ error: 'Sign-up abhi band hai.' });
    const b = req.body || {};
    const code = String(b.code ?? '').trim();
    const ok = code.length === process.env.SIGNUP_CODE.length && crypto.timingSafeEqual(Buffer.from(code), Buffer.from(process.env.SIGNUP_CODE));
    if (!ok) {
      fails.set(ip, { n: (f?.until ?? 0) > Date.now() ? f!.n + 1 : 1, until: Date.now() + 15 * 60_000 });
      return res.status(401).json({ error: 'Setup code galat hai.' });
    }
    const name = String(b.name ?? '').trim().slice(0, 60);
    const username = String(b.username ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    if (name.length < 2) return res.status(400).json({ error: 'Apna naam likhiye.' });
    if (!/^[a-z0-9._@-]{3,40}$/.test(username) || username === DEMO.username) return res.status(400).json({ error: 'Username 3-40 akshar: a-z, 0-9, . _ @ - (ya mobile number).' });
    if (password.length < 6) return res.status(400).json({ error: 'Password kam se kam 6 akshar ka.' });
    const salt = crypto.randomBytes(16).toString('hex');
    users.push({ username, name, role: 'Owner', salt, hash: hashPw(password, salt), onboarded: false, created: new Date().toISOString() });
    save(USERS, users);
    // A new owner = their own shop: start the shop details fresh (onboarding fills them), keep language and orb look.
    profile.set(mergeProfile(profile.get(), { owner_name: name, shop_name: '', city: '', phone: '', whatsapp: '', email: '', photo: '',
      address: '', pincode: '', license_type: '', gstin: '', pan: '', upi: '' }));
    fails.delete(ip);
    const token = startSession(req, res, username);
    res.json({ user: userFor(username), token });
  });

  // Voice onboarding finished (or skipped): don't show it again.
  r.post('/onboarded', (req, res) => {
    const me = currentUser(req);
    if (!me) return res.status(401).json({ error: 'Not signed in' });
    const u = users.find(x => x.username === me.username);
    if (u && u.onboarded === false) { u.onboarded = true; save(USERS, users); }
    res.json({ ok: true });
  });

  // Beta: see what a new owner sees (sign-up form, voice onboarding) without an account or setup code.
  r.post('/beta', (req, res) => {
    if (!demoEnabled()) return res.status(403).json({ error: 'Beta abhi band hai' });
    const name = String(req.body?.name ?? '').trim().slice(0, 60);
    if (name.length < 2) return res.status(400).json({ error: 'Apna naam likhiye.' });
    const token = startSession(req, res, BETA, name);
    res.json({ user: userFor(BETA, sessions[token]), token });
  });

  r.post('/demo', (req, res) => {
    if (!demoEnabled()) return res.status(403).json({ error: 'Demo login is off' });
    const token = startSession(req, res, DEMO.username);
    res.json({ user: DEMO, token });
  });

  // Owner adds and removes staff logins. A removed staff member is signed out at once.
  const ownerOf = (req: Request, res: Response) => {
    const me = currentUser(req);
    if (!me) { res.status(401).json({ error: 'Not signed in' }); return null; }
    if (me.role !== 'Owner' || me.username === DEMO.username || me.username === BETA) { res.status(403).json({ error: me.role === 'Owner' ? 'Demo mein staff nahi jod sakte.' : OWNER_ONLY }); return null; }
    return me;
  };
  const staffList = () => users.filter(u => u.role === 'Staff').map(u => ({ username: u.username, name: u.name, created: u.created ?? '' }));
  r.get('/staff', (req, res) => { if (ownerOf(req, res)) res.json(staffList()); });
  r.post('/staff', (req, res) => {
    if (!ownerOf(req, res)) return;
    const b = req.body || {};
    const name = String(b.name ?? '').trim().slice(0, 60);
    const username = String(b.username ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    if (name.length < 2) return res.status(400).json({ error: 'Staff ka naam likhiye.' });
    if (!/^[a-z0-9._@-]{3,40}$/.test(username) || username === DEMO.username || username === BETA) return res.status(400).json({ error: 'Username 3-40 akshar: a-z, 0-9, . _ @ - (ya mobile number).' });
    if (users.some(u => u.username === username)) return res.status(409).json({ error: `Username ${username} pehle se hai.` });
    if (password.length < 6) return res.status(400).json({ error: 'Password kam se kam 6 akshar ka.' });
    const salt = crypto.randomBytes(16).toString('hex');
    users.push({ username, name, role: 'Staff', salt, hash: hashPw(password, salt), onboarded: true, created: new Date().toISOString() });
    save(USERS, users);
    res.json(staffList());
  });
  r.delete('/staff/:username', (req, res) => {
    if (!ownerOf(req, res)) return;
    const name = String(req.params.username).toLowerCase();
    const u = users.find(x => x.username === name && x.role === 'Staff');
    if (!u) return res.status(404).json({ error: 'Ye staff nahi mila.' });
    users = users.filter(x => x !== u);
    save(USERS, users);
    let out = false;
    for (const [k, s] of Object.entries(sessions)) if (s.username === u.username) { delete sessions[k]; out = true; }
    if (out) save(SESSIONS, sessions);
    res.json(staffList());
  });

  r.post('/logout', (req, res) => {
    const t = cookieToken(req);
    if (t && sessions[t]) { delete sessions[t]; save(SESSIONS, sessions); }
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  return r;
}

/** Names of current staff: only their names are shown on cash book entries. */
export const staffNames = () => new Set(users.filter(u => u.role === 'Staff').map(u => u.name));
