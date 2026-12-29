// WhatsApp via Baileys (unofficial WhatsApp Web link). The owner scans a QR once; POs then go
// from the owner's own number. Only to saved supplier numbers, one at a time, never in bulk.
import fs from 'node:fs';
import QRCode from 'qrcode';
import pino from 'pino';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers, downloadMediaMessage, type WAMessage } from '@whiskeysockets/baileys';

/** One incoming chat message for the WhatsApp AI. phone: 10 digits (Indian) or full number. */
export interface Incoming { jid: string; phone: string; name: string; text?: string; audio?: Buffer; audioMime?: string }
let onIncoming: ((m: Incoming) => void) | null = null;
let allowed: (phone: string) => boolean = () => false; // checked BEFORE a message is opened or downloaded
const sentByAI = new Set<string>(); // ids of our own replies, so the self-chat never answers itself
export const setIncoming = (fn: (m: Incoming) => void, allow: (phone: string) => boolean) => { onIncoming = fn; allowed = allow; };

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
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify' || !onIncoming) return;
    for (const m of messages) void readIncoming(m).then(x => x && onIncoming?.(x)).catch(e => console.warn('WA in:', e.message));
  });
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

/** A private chat message (text or voice note) from someone else; groups, status and own messages are skipped. */
async function readIncoming(m: WAMessage): Promise<Incoming | null> {
  const k = m.key as WAMessage['key'] & { remoteJidAlt?: string; senderPn?: string };
  const jid = k.remoteJid ?? '';
  if (!m.message || jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return null;
  if (k.id && sentByAI.has(k.id)) return null;
  // The owner's own "Message yourself" chat is their private line to the AI; other own messages are skipped.
  const selfIds = [me && `${me}@s.whatsapp.net`, (sock?.user as { lid?: string } | undefined)?.lid?.replace(/:\d+@/, '@')].filter(Boolean);
  const selfChat = selfIds.includes(jid.replace(/:\d+@/, '@'));
  if (k.fromMe && !selfChat) return null;
  if (selfChat && me) {
    const phone0 = me.startsWith('91') && me.length === 12 ? me.slice(2) : me;
    if (!allowed(phone0)) return null;
    const msg0 = m.message.ephemeralMessage?.message ?? m.message;
    const text0 = msg0.conversation ?? msg0.extendedTextMessage?.text ?? undefined;
    let audio0: Buffer | undefined;
    if (msg0.audioMessage) audio0 = await downloadMediaMessage(m, 'buffer', {}) as Buffer;
    if (!text0 && !audio0) return null;
    return { jid, phone: phone0, name: m.pushName ?? '', text: text0, audio: audio0, audioMime: (msg0.audioMessage?.mimetype ?? 'audio/ogg').split(';')[0] };
  }
  // WhatsApp may hide the number behind a LID: find the phone-number id.
  let pn = [jid, k.remoteJidAlt, k.senderPn].find(x => x?.endsWith('@s.whatsapp.net'));
  if (!pn && jid.endsWith('@lid')) {
    try { pn = await (sock as any)?.signalRepository?.lidMapping?.getPNForLID?.(jid); } catch { /* unknown */ }
  }
  if (!pn) return null;
  const digits = pn.split('@')[0].split(':')[0];
  const phone = digits.startsWith('91') && digits.length === 12 ? digits.slice(2) : digits;
  if (!allowed(phone)) return null; // friends, family, customers: never read, never downloaded, never answered
  const msg = m.message.ephemeralMessage?.message ?? m.message;
  const text = msg.conversation ?? msg.extendedTextMessage?.text ?? msg.imageMessage?.caption ?? undefined;
  let audio: Buffer | undefined, audioMime: string | undefined;
  if (msg.audioMessage) {
    audio = await downloadMediaMessage(m, 'buffer', {}) as Buffer;
    audioMime = (msg.audioMessage.mimetype ?? 'audio/ogg').split(';')[0];
  }
  if (!text && !audio) return null;
  return { jid, phone, name: m.pushName ?? '', text, audio, audioMime };
}

/** Reply in a chat (the AI), with "typing…" shown first. */
export async function waReply(jid: string, text: string) {
  if (!sock || state !== 'open') return;
  const sent = await sock.sendMessage(jid, { text: `🤖 ${text}` });
  if (sent?.key.id) { sentByAI.add(sent.key.id); if (sentByAI.size > 500) sentByAI.delete(sentByAI.values().next().value!); }
}
export async function waTyping(jid: string, on = true) {
  try { await sock?.sendPresenceUpdate(on ? 'composing' : 'paused', jid); } catch { /* not important */ }
}

/** Reconnect on server start if this server was linked before. */
export function waResume() { if (fs.existsSync(`${AUTH}/creds.json`)) waConnect().catch(e => console.warn('WhatsApp resume failed:', e.message)); }
