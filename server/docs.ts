// Scheme documents on disk: crop photos to the paper, keep file types, serve them, clean up unused ones.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { PaperBox } from './extract.js';
import { schemes } from './data.js';
import { cloudDoc, cloudDocGone } from './cloud.js';

export const UPLOADS = 'uploads';
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };

/**
 * Store an uploaded file under a name with its real extension. Photos: turned upright, cropped to the paper
 * (when the AI found it and it is clearly smaller than the photo), shrunk to max 1600 px, saved as JPEG.
 */
export async function keepDoc(tmp: string, original: string, mime: string, box: PaperBox | null): Promise<{ path: string; kind: 'image' | 'pdf' | 'file'; cropped: boolean }> {
  const base = path.basename(tmp);
  const ext = (original.toLowerCase().split('.').pop() ?? '').replace(/[^a-z0-9]/g, '') || EXT[mime] || 'bin';
  const isImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext);
  if (!isImage) {
    const out = `${base}.${ext}`;
    fs.renameSync(tmp, path.join(UPLOADS, out));
    cloudDoc(out);
    return { path: out, kind: ext === 'pdf' ? 'pdf' : 'file', cropped: false };
  }
  const out = `${base}.jpg`;
  let img = sharp(tmp, { failOn: 'none' }).rotate(); // EXIF upright
  let cropped = false;
  const meta = await sharp(await img.toBuffer()).metadata();
  const W = meta.width ?? 0, H = meta.height ?? 0;
  if (box && W && H) {
    const pad = 0.02; // keep a thin margin so no text edge is cut
    const x0 = Math.max(0, box.xmin - pad), y0 = Math.max(0, box.ymin - pad), x1 = Math.min(1, box.xmax + pad), y1 = Math.min(1, box.ymax + pad);
    const area = (x1 - x0) * (y1 - y0);
    // Only crop when the box is sane: not tiny (bad detection) and not almost the whole photo (nothing to gain).
    if (x1 > x0 && y1 > y0 && area > 0.03 && area < 0.9) {
      img = sharp(await img.toBuffer()).extract({ left: Math.round(x0 * W), top: Math.round(y0 * H), width: Math.round((x1 - x0) * W), height: Math.round((y1 - y0) * H) });
      cropped = true;
    }
  }
  await img.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(UPLOADS, out));
  fs.rmSync(tmp, { force: true });
  cloudDoc(out);
  return { path: out, kind: 'image', cropped };
}

/** Safe path for a stored document name (no folders, no ..). */
export function docFile(name: string) {
  const n = path.basename(name);
  if (!/^[a-f0-9]{16,64}(\.[a-z0-9]{1,5})?$/.test(n)) return null;
  const f = path.resolve(UPLOADS, n);
  return fs.existsSync(f) ? f : null;
}

/** Delete files no saved scheme uses, once they are older than 7 days. */
export function cleanUploads(days = 7) {
  const used = new Set(schemes.all().flatMap(s => (s.documents ?? []).map(d => path.basename(d.path))));
  const cutoff = Date.now() - days * 86_400_000;
  const gone: string[] = [];
  for (const f of fs.readdirSync(UPLOADS)) {
    const full = path.join(UPLOADS, f);
    if (used.has(f) || fs.statSync(full).mtimeMs > cutoff) continue;
    fs.rmSync(full, { force: true }); gone.push(f);
  }
  if (gone.length) console.log(`Cleaned ${gone.length} unused upload(s)`);
  cloudDocGone(gone);
}
