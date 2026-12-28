import fs from 'node:fs/promises';
import mammoth from 'mammoth';
// @ts-expect-error no types; deep import avoids pdf-parse's debug test-file read
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { SCHEME_FIELDS } from './voiceConfig.js';

async function readText(file: string, name: string) {
  const buf = await fs.readFile(file);
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'pdf') return (await pdfParse(buf)).text as string;
  if (ext === 'docx') return (await mammoth.extractRawText({ buffer: buf })).value;
  if (ext === 'txt') return buf.toString('utf8');
  throw new Error('Only PDF, DOCX or TXT');
}

function prompt() {
  const today = new Date().toISOString().slice(0, 10);
  return `Extract ONE supplier scheme for a liquor shop from the document. Today is ${today}.
Return a JSON object using only keys from this JSON Schema, and only the details the document states (never guess; keep cases and bottles separate):
${JSON.stringify(SCHEME_FIELDS.properties)}`;
}

async function viaOpenAI(text: string) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.EXTRACT_MODEL || 'gpt-4.1-mini',
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: prompt() }, { role: 'user', content: text }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'OpenAI extract failed');
  return JSON.parse(data.choices[0].message.content || '{}');
}

async function viaGemini(text: string) {
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt() }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || 'Gemini extract failed');
  return JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
}

export async function extractScheme(file: string, name: string) {
  const text = (await readText(file, name)).slice(0, 20000);
  if (!text.trim()) throw new Error('No text found in document');
  let out: Record<string, unknown>;
  try {
    if (!process.env.OPENAI_API_KEY) throw new Error('no OpenAI key');
    out = await viaOpenAI(text);
  } catch (e) {
    if (!process.env.GEMINI_API_KEY) throw e;
    console.warn('OpenAI extract failed, using Gemini:', (e as Error).message);
    out = await viaGemini(text);
  }
  const allowed = new Set(Object.keys(SCHEME_FIELDS.properties));
  return Object.fromEntries(Object.entries(out).filter(([k]) => allowed.has(k)));
}
