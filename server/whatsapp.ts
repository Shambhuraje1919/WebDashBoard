// WhatsApp via Baileys (unofficial WhatsApp Web link). The owner scans a QR once; POs then go
// from the owner's own number. Only to saved supplier numbers, one at a time, never in bulk.
import fs from 'node:fs';
import QRCode from 'qrcode';
import pino from 'pino';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } from '@whiskeysockets/baileys';

const AUTH = 'data/wa-auth'; // login keys: inside data/, which is never committed
type State = 'off' | 'connecting' | 'qr' | 'open';
let sock: ReturnType<typeof makeWASocket> | null = null;
let state: State = 'off';
let qr: string | null = null;      // data URL of the current QR
let me: string | null = null;      // linked number
let lastSend = 0;
let retries = 0;

export const waStatus = () => ({ state, qr: state === 'qr' ? qr : null, me });

export async function waConnect() {
  if (sock && state !== 'off') return waStatus();
  state = 'connecting';
  const { state: auth, saveCreds } = await useMultiFileAuthState(AUTH);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined as any }));
  sock = makeWASocket({
    auth, version, browser: Browsers.ubuntu('FreeDive AI'),
    logger: pino({ level: 'silent' }) as any, printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false,
  });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async u => {
    if (u.qr) { qr = await QRCode.toDataURL(u.qr, { margin: 1, width: 320 }); state = 'qr'; }
    if (u.connection === 'open') { state = 'open'; qr = null; retries = 0; me = (sock?.user?.id ?? '').split(':')[0].split('@')[0] || null; console.log('WhatsApp linked'); }
    if (u.connection === 'close') {
      const code = (u.lastDisconnect?.error as any)?.output?.statusCode;
      sock = null;
      if (code === DisconnectReason.loggedOut) { state = 'off'; me = null; fs.rmSync(AUTH, { recursive: true, force: true }); console.log('WhatsApp logged out'); return; }
      // Restart-required (right after a scan) or a dropped linked session: reconnect with a growing wait.
      // An unscanned QR that expired just stops; the owner taps "QR dikhao" again.
      state = 'off'; qr = null;
      const linked = !!auth.creds.registered || code === DisconnectReason.restartRequired;
      if (linked && retries++ < 6) setTimeout(() => { waConnect().catch(() => {}); }, code === DisconnectReason.restartRequired ? 300 : Math.min(30_000, 2000 * retries));
    }
  });
  return waStatus();
}

export async function waLogout() {
  try { await sock?.logout(); } catch { /* already gone */ }
  sock = null; state = 'off'; qr = null; me = null;
  fs.rmSync(AUTH, { recursive: true, force: true });
}

/** Send a PDF with a caption to one number (digits with country code). */
export async function waSendDocument(phone: string, pdf: Buffer, fileName: string, caption: string) {
  if (!sock || state !== 'open') throw new Error('WhatsApp connect nahi hai');
  const wait = 3000 - (Date.now() - lastSend);        // gentle pace, never bursts
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const hit = (await sock.onWhatsApp(phone))?.[0];
  if (!hit?.exists) throw new Error(`+${phone} WhatsApp pe nahi hai`);
  await sock.sendMessage(hit.jid, { document: pdf, mimetype: 'application/pdf', fileName, caption });
  lastSend = Date.now();
}

export async function waSendText(phone: string, text: string) {
  if (!sock || state !== 'open') throw new Error('WhatsApp connect nahi hai');
  const wait = 3000 - (Date.now() - lastSend);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const hit = (await sock.onWhatsApp(phone))?.[0];
  if (!hit?.exists) throw new Error(`+${phone} WhatsApp pe nahi hai`);
  await sock.sendMessage(hit.jid, { text });
  lastSend = Date.now();
}

/** Reconnect on server start if this server was linked before. */
export function waResume() { if (fs.existsSync(`${AUTH}/creds.json`)) waConnect().catch(e => console.warn('WhatsApp resume failed:', e.message)); }
