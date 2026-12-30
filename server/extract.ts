import fs from 'node:fs/promises';
import mammoth from 'mammoth';
import { SCHEME_FIELDS } from './voiceConfig.js';
import { iso } from '../src/domain/shop.js';

/** All text of a PDF with the current pdf.js (the old pdf-parse copy from 2018 failed on many new PDFs). */
async function pdfText(buf: Buffer): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buf), verbosity: 0 });
  try {
    const doc = await task.promise, pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 30); i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      pages.push(c.items.map(it => ('str' in it ? it.str + (it.hasEOL ? '\n' : ' ') : '')).join(''));
    }
    return pages.join('\n\n');
  } finally { await task.destroy(); }
}

const IMAGE: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };

/** Text for text documents; for photos and scanned PDFs (no text layer) the file itself, read by a vision model. */
async function readDoc(file: string, name: string): Promise<{ text: string } | { mime: string; data: Buffer }> {
  const buf = await fs.readFile(file);
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (IMAGE[ext]) return { mime: IMAGE[ext], data: buf };
  if (ext === 'pdf') {
    // A broken PDF that even pdf.js cannot read: let the AI read the file itself.
    let text = '';
    try { text = await pdfText(buf); } catch (e) { console.warn('pdf text read failed, sending the PDF itself:', (e as Error).message); }
    return text.replace(/\s+/g, '').length > 40 ? { text } : { mime: 'application/pdf', data: buf };
  }
  if (ext === 'docx') return { text: (await mammoth.extractRawText({ buffer: buf })).value };
  if (ext === 'txt') return { text: buf.toString('utf8') };
  throw new Error('Only PDF, DOCX, TXT or a photo');
}

const BOX_NOTE = `
This is a photo. Also return "paper_box": [ymin, xmin, ymax, xmax] on a 0-1000 scale: the whole sheet of paper or document in the photo (all four edges, including margins), so the app can crop away the background. Leave paper_box out if the paper already fills the photo.`;

function prompt() {
  const today = iso();
  return `Extract ONE supplier scheme for a liquor shop from the document (it may be a phone photo of a printed or handwritten scheme letter, possibly tilted; read it carefully). Today is ${today}.
name only if the document gives the scheme a real title (never a circular, letter or reference number; leave it out otherwise, the app names it).
Return a JSON object using only keys from this JSON Schema, and only the details the document states (never guess; keep cases and bottles separate):
${JSON.stringify(SCHEME_FIELDS.properties)}`;
}

type Doc = { text: string } | { mime: string; data: Buffer };

async function viaOpenAI(doc: Doc) {
  if ('mime' in doc && !doc.mime.startsWith('image/')) throw new Error('OpenAI path reads images and text only');
  const user = 'text' in doc ? doc.text
    : [{ type: 'image_url', image_url: { url: `data:${doc.mime};base64,${doc.data.toString('base64')}` } }];
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.EXTRACT_MODEL || 'gpt-4.1-mini',
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: prompt() }, { role: 'user', content: user }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'OpenAI extract failed');
  return JSON.parse(data.choices[0].message.content || '{}');
}

async function viaGemini(doc: Doc) {
  const photo = 'mime' in doc && doc.mime.startsWith('image/');
  const part = 'text' in doc ? { text: doc.text } : { inlineData: { mimeType: doc.mime, data: doc.data.toString('base64') } };
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt() + (photo ? BOX_NOTE : '') }] },
      contents: [{ role: 'user', parts: [part] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'Gemini extract failed');
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
}

export interface PaperBox { ymin: number; xmin: number; ymax: number; xmax: number } // 0..1

export async function extractScheme(file: string, name: string): Promise<{ fields: Record<string, unknown>; box: PaperBox | null }> {
  const doc = await readDoc(file, name);
  if ('text' in doc) { doc.text = doc.text.slice(0, 20000); if (!doc.text.trim()) throw new Error('No text found in document'); }
  // Photos and scanned PDFs: Gemini reads them natively (images and PDFs); OpenAI is the fallback for photos.
  const order = 'text' in doc ? [viaOpenAI, viaGemini] : [viaGemini, viaOpenAI];
  const keyFor = (f: typeof viaOpenAI) => (f === viaOpenAI ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY);
  let out: Record<string, unknown> | null = null, err: unknown = new Error('No AI key set for reading documents');
  for (const f of order) {
    if (!keyFor(f)) continue;
    // Busy / overloaded answers are usually gone in a second or two: retry twice before moving on.
    for (let attempt = 0; attempt < 3 && !out; attempt++) {
      try { out = await f(doc); } catch (e) {
        err = e;
        const busy = /high demand|overloaded|unavailable|try again|rate limit|429|503/i.test((e as Error).message);
        console.warn(`${f.name} extract failed (try ${attempt + 1}):`, (e as Error).message);
        if (!busy) break;
        await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
    if (out) break;
  }
  if (!out) throw err;
  const allowed = new Set(Object.keys(SCHEME_FIELDS.properties));
  const b = out.paper_box as number[] | undefined;
  const box = Array.isArray(b) && b.length === 4 && b.every(n => typeof n === 'number')
    ? { ymin: b[0] / 1000, xmin: b[1] / 1000, ymax: b[2] / 1000, xmax: b[3] / 1000 } : null;
  return { fields: Object.fromEntries(Object.entries(out).filter(([k]) => allowed.has(k))), box };
}
