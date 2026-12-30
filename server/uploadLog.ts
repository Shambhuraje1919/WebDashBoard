// Upload history: who uploaded what, when, from which IP and device. Kept 90 days (an IP is personal data:
// only for security checks). Stored like all shop data, so it is in Supabase too.
import type { Request } from 'express';
import { collection } from './store.js';

export interface UploadRow {
  id: string; at: string; user: string; ip: string; device: string;
  kind: 'scheme' | 'po-pdf'; file: string; kb: number; ok: boolean; note?: string;
}
export const uploadLog = collection<UploadRow>('upload_log');
const KEEP_MS = 90 * 86_400_000;

/** The caller's real address: Render sits behind Cloudflare, so the socket address is the proxy's. */
export function clientIp(req: Request) {
  const h = (k: string) => String(req.headers[k] ?? '').split(',')[0].trim();
  return (h('cf-connecting-ip') || h('x-forwarded-for') || req.socket.remoteAddress || '?').replace(/^::ffff:/, '');
}

/** "Android phone · Chrome", "Windows PC · Edge"… from the user agent. */
export function device(ua = '') {
  const os = /Android/i.test(ua) ? 'Android phone' : /iPhone|iPad/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows PC'
    : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Device';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome'
    : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${os} · ${br}`;
}

export function logUpload(req: Request, kind: UploadRow['kind'], ok: boolean, info: { file?: string; bytes?: number; note?: string } = {}) {
  try {
    const cutoff = new Date(Date.now() - KEEP_MS).toISOString();
    if (uploadLog.all().some(r => r.at < cutoff)) uploadLog.replace(uploadLog.all().filter(r => r.at >= cutoff));
    uploadLog.insert({
      at: new Date().toISOString(),
      user: (req as any).user?.name || (req as any).user?.username || '?',
      ip: clientIp(req), device: device(String(req.headers['user-agent'] ?? '')),
      kind, file: (info.file ?? req.file?.originalname ?? '?').slice(0, 120),
      kb: Math.round((info.bytes ?? req.file?.size ?? Number(req.headers['content-length'] ?? 0)) / 1024),
      ok, ...(info.note ? { note: info.note.slice(0, 160) } : {}),
    });
  } catch (e) { console.warn('[uploads] log failed:', (e as Error).message); } // never break an upload over the log
}
