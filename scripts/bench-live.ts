// Latency benchmark for Gemini Live models with our real prompt + tools.
// Run: npx tsx scripts/bench-live.ts [runs]
import 'dotenv/config';
import { GoogleGenAI, type Session } from '@google/genai';
import { geminiLiveConfig } from '../server/voiceConfig.js';

const MODELS = [
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-latest',
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-3.8-live',
  'gemini-4-live',
];
const RUNS = Number(process.argv[2] || 3);
if (process.argv[3]) MODELS.splice(0, MODELS.length, ...process.argv[3].split(','));
const SIMPLE = 'Hello, kaise ho?';
const OFFER = 'Blenders Pride 750ml pe 2 lo 1 free, kal se 31 tak.';
const TIMEOUT = 15000;

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY!, httpOptions: { apiVersion: 'v1alpha' } });

interface Turn { firstAudio: number | null; tool: boolean; fieldsOk: boolean }

async function once(model: string) {
  let onMsg: (m: any) => void = () => {};
  const t0 = performance.now();
  let opened!: () => void;
  const open = new Promise<void>(r => (opened = r));
  const session: Session = await ai.live.connect({
    model, config: geminiLiveConfig() as any,
    callbacks: { onopen: () => opened(), onmessage: m => onMsg(m), onerror: () => {}, onclose: () => {} },
  });
  await open;
  const connect = performance.now() - t0;

  const turn = (text: string) => new Promise<Turn>(resolve => {
    const t = performance.now();
    const res: Turn = { firstAudio: null, tool: false, fieldsOk: false };
    const timer = setTimeout(() => resolve(res), TIMEOUT);
    onMsg = m => {
      if (m.toolCall?.functionCalls) {
        for (const fc of m.toolCall.functionCalls) {
          if (fc.name === 'update_offer_fields') {
            res.tool = true;
            const f = fc.args?.fields || {};
            res.fieldsOk = f.offer_type === 'bogo' && Number(f.buy_qty) === 2 && Number(f.get_qty) === 1 && /blenders/i.test(JSON.stringify(f.brands));
          }
        }
        session.sendToolResponse({ functionResponses: m.toolCall.functionCalls.map((fc: any) => ({ id: fc.id, name: fc.name, response: { ok: true, missing: ['name'] } })) });
      }
      for (const p of m.serverContent?.modelTurn?.parts || []) {
        if (p.inlineData?.data && res.firstAudio === null) res.firstAudio = performance.now() - t;
      }
      if (m.serverContent?.turnComplete && res.firstAudio !== null) { clearTimeout(timer); resolve(res); }
    };
    session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true });
  });

  const simple = await turn(SIMPLE);
  const offer = await turn(OFFER);
  session.close();
  return { connect, simple, offer };
}

const med = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const fmt = (n: number | null) => (n == null ? '—' : `${Math.round(n)} ms`);

const rows: string[][] = [];
for (const model of MODELS) {
  const c: number[] = [], s: number[] = [], o: number[] = [];
  let toolOk = 0, err = '';
  for (let i = 0; i < RUNS; i++) {
    try {
      const r = await once(model);
      c.push(r.connect);
      if (r.simple.firstAudio != null) s.push(r.simple.firstAudio);
      if (r.offer.firstAudio != null) o.push(r.offer.firstAudio);
      if (r.offer.fieldsOk) toolOk++;
    } catch (e) { err = (e as Error).message.slice(0, 60); }
    process.stdout.write('.');
  }
  rows.push([model, fmt(med(c)), fmt(med(s)), s.length ? `${fmt(Math.min(...s))}–${fmt(Math.max(...s))}` : '—', fmt(med(o)), `${toolOk}/${RUNS}`, err]);
}
console.log('\n');
console.log(JSON.stringify(rows));
