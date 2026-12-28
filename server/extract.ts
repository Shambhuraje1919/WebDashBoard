import fs from 'node:fs/promises';
import mammoth from 'mammoth';
// @ts-expect-error no types; deep import avoids pdf-parse's debug test-file read
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { SCHEME_FIELDS } from './voiceConfig.js';

const IMAGE: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };

/** Text for text documents; for photos and scanned PDFs (no text layer) the file itself, read by a vision model. */
async function readDoc(file: string, name: string): Promise<{ text: string } | { mime: string; data: Buffer }> {
  const buf = await fs.readFile(file);
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (IMAGE[ext]) return { mime: IMAGE[ext], data: buf };
  if (ext === 'pdf') {
    const text = ((await pdfParse(buf)).text as string) ?? '';
    return text.replace(/\s+/g, '').length > 40 ? { text } : { mime: 'application/pdf', data: buf };
  }
  if (ext === 'docx') return { text: (await mammoth.extractRawText({ buffer: buf })).value };
  if (ext === 'txt') return { text: buf.toString('utf8') };
  throw new Error('Only PDF, DOCX, TXT or a photo');
}

function prompt() {
  const today = new Date().toISOString().slice(0, 10);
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
  const part = 'text' in doc ? { text: doc.text } : { inlineData: { mimeType: doc.mime, data: doc.data.toString('base64') } };
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt() }] },
      contents: [{ role: 'user', parts: [part] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'Gemini extract failed');
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
}

export async function extractScheme(file: string, name: string) {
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
  return Object.fromEntries(Object.entries(out).filter(([k]) => allowed.has(k)));
}
