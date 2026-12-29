// WhatsApp AI: the owner and allowed staff chat (text or voice note) with FreeDive on WhatsApp.
// Gemini understands the message and calls tools; tools run here on the same data as the app,
// so every change shows on open screens at once. Staff may only record sales, stock and deliveries.
import fs from 'node:fs';
import { products, prices, suppliers, schemes, pos, profile } from './data.js';
import { moves, khata, claims, shopInfo } from './shop.js';
import { waReply, waTyping, waStatus, type Incoming } from './whatsapp.js';
import { PRODUCT, toGemini } from './voiceConfig.js';
import { matchProducts, whichProduct, notFound, type ProductDesc } from '../src/domain/draft.js';
import { stockOf, lowStock, salesOn, salesValue, khataBalances, claimSummary, reminders, dayWord, iso, addDays, bottleRate, type Move, type Owed } from '../src/domain/shop.js';
import { inr } from '../src/domain/money.js';
import type { Product } from '../src/domain/types.js';
import type { WaUser } from '../src/domain/profile.js';

type Out = { ok: boolean; say: string };
const id8 = () => crypto.randomUUID().slice(0, 8);
const rs = (p: number) => inr(Math.round(p)).replace('₹', '₹ ');
const cs0 = (p: Product) => p.case_sizes[0] ?? 12;
const peti = (n: number, p: Product) => {
  const c = Math.trunc(n / cs0(p)), l = n % cs0(p);
  return [c && `${c} peti`, l && `${l} bottle`].filter(Boolean).join(' ') || '0';
};
const norm = (s?: string) => (s ?? '').trim().toLowerCase();

// ---------- who may talk ----------
export function whoIs(phone: string): WaUser | null {
  const pr = profile.get();
  if (!pr.wa_ai) return null;
  const linked = (waStatus().me ?? '').replace(/^91(?=\d{10}$)/, ''); // the number WhatsApp is linked to = the owner
  const own = [pr.phone, pr.whatsapp, linked].filter(Boolean);
  if (own.includes(phone)) return { name: pr.owner_name || 'Owner', phone, role: 'owner' };
  return pr.wa_allowed.find(u => u.phone === phone) ?? null;
}

// ---------- per-sender memory, undo and pacing ----------
const history = new Map<string, { role: 'user' | 'model'; parts: unknown[] }[]>();
const undos = new Map<string, { label: string; run: () => void }[]>();
const queue = new Map<string, Promise<void>>();
const recent = new Map<string, number[]>();
const pushUndo = (who: string, label: string, run: () => void) => {
  const u = undos.get(who) ?? [];
  u.push({ label, run }); if (u.length > 10) u.shift(); undos.set(who, u);
};

function product(d?: ProductDesc): Product | string {
  // The model sometimes adds a type / category the owner never said: retry without them.
  let m = matchProducts(d ?? {}, products.all());
  if (!m.length && d && (d.type || d.category)) m = matchProducts({ ...d, type: undefined, category: undefined }, products.all());
  return m.length === 1 ? m[0] : m.length ? whichProduct(m) : notFound(d ?? {}, products.all());
}
const units = (p: Product, a: { cases?: number; bottles?: number }) => Math.round((Number(a.cases) || 0) * cs0(p) + (Number(a.bottles) || 0));
const addMoves = (rows: Omit<Move, 'id' | 'at'>[]) => {
  const made = rows.map(r => ({ ...r, id: id8(), at: new Date().toISOString() }) as Move);
  moves.replace([...moves.all(), ...made]);
  return made;
};
const delMoves = (ids: string[]) => { const s = new Set(ids); moves.replace(moves.all().filter(m => !s.has(m.id))); };

/** Scheme benefits on saved POs (same as the app's Scheme paisa tab). */
function owed(): Owed[] {
  const out: Owed[] = [];
  for (const po of pos.all()) {
    const snap = po.snapshot as { lines?: { chosen?: { scheme: { name: string; kind: string }; free: Owed['free'] | null; benefit_paise: number | null } | null }[] } | undefined;
    for (const l of snap?.lines ?? []) {
      const c = l.chosen;
      if (!c || c.scheme.kind === 'TARGET' || (!c.benefit_paise && !c.free?.qty)) continue;
      out.push({ supplier_id: po.supplier_id, po_id: po.id, po_no: po.no, po_date: po.po_date, scheme: c.scheme.name, amount_paise: c.benefit_paise ?? null, ...(c.free?.qty ? { free: c.free } : {}) });
    }
  }
  return out;
}
const supplierId = (name?: string) => {
  const n = norm(name);
  return n ? (suppliers.all().find(s => norm(s.name) === n) ?? suppliers.all().find(s => norm(s.name).includes(n) || n.includes(norm(s.name).split(' ')[0])))?.id : undefined;
};
const supName = (id: string) => suppliers.all().find(s => s.id === id)?.name ?? id;

// ---------- tools ----------
const STAFF_OK = new Set(['record_sale', 'stock', 'find_schemes', 'undo']);

async function runTool(name: string, a: any, u: WaUser): Promise<Out> {
  if (u.role !== 'owner' && !STAFF_OK.has(name)) return { ok: false, say: 'Ye sirf malik dekh sakte hain.' };
  const who = u.phone;
  switch (name) {
    case 'record_sale': {
      const items: { product?: ProductDesc; cases?: number; bottles?: number }[] = a.items ?? [];
      if (!items.length) return { ok: false, say: 'Kya bika aur kitna?' };
      const date = a.day === 'yesterday' ? addDays(iso(), -1) : iso();
      const rows: Omit<Move, 'id' | 'at'>[] = [], said: string[] = [];
      for (const it of items) {
        const p = product(it.product);
        if (typeof p === 'string') return { ok: false, say: p };
        const n = units(p, it);
        if (!n) return { ok: false, say: `${p.name} kitna bika: peti ya bottle?` };
        rows.push({ date, product_id: p.id, units: -n, kind: 'sale', note: u.role === 'staff' ? `WhatsApp: ${u.name}` : 'WhatsApp' });
        said.push(`${p.name} ${peti(n, p)}`);
      }
      const made = addMoves(rows);
      pushUndo(who, 'bikri', () => delMoves(made.map(m => m.id)));
      const low = lowStock(moves.all(), products.all()).filter(x => rows.some(r => r.product_id === x.p.id));
      const warn = !low.length ? '' : low[0].n <= 0 ? ` ${low[0].p.name} ka stock khatam dikh raha hai: ginti likh do.` : ` ${low[0].p.name} sirf ${peti(low[0].n, low[0].p)} bacha.`;
      return { ok: true, say: `Likh liya: ${said.join(', ')}.${warn}` };
    }
    case 'stock': {
      const st = stockOf(moves.all());
      if (a.action === 'low') {
        const low = lowStock(moves.all(), products.all());
        return { ok: true, say: low.length ? `${low.length} cheez kam:\n${low.slice(0, 8).map(x => `• ${x.p.name}: ${x.n <= 0 ? 'khatam' : peti(x.n, x.p)}`).join('\n')}` : 'Sab stock theek hai.' };
      }
      if (a.action === 'receive_po') {
        const list = [...pos.all()].sort((x, y) => (y.no ?? 0) - (x.no ?? 0));
        const got = new Set(moves.all().filter(m => m.po_id).map(m => m.po_id));
        const po = a.po_no ? list.find(p => p.no === Number(a.po_no)) : list.find(p => !got.has(p.id));
        if (!po) return { ok: false, say: a.po_no ? `PO ${a.po_no} nahi mila.` : 'Koi PO baaki nahi.' };
        if (got.has(po.id)) return { ok: false, say: `PO ${po.no} ka maal pehle hi stock mein hai.` };
        const made = addMoves(po.lines.filter(l => l.product_id).map(l => ({ date: iso(), product_id: l.product_id, units: l.cases * l.case_size + l.loose, kind: 'buy' as const, po_id: po.id })));
        pushUndo(who, `PO ${po.no} ka maal`, () => delMoves(made.map(m => m.id)));
        return { ok: true, say: `PO ${po.no} ka maal stock mein: ${made.reduce((s, m) => s + m.units, 0)} bottle.` };
      }
      if (a.action === 'count') {
        const p = product(a.product);
        if (typeof p === 'string') return { ok: false, say: p };
        if (a.cases == null && a.bottles == null) return { ok: false, say: `${p.name} abhi kitna hai?` };
        const counted = units(p, a), expected = st.get(p.id) ?? 0, diff = counted - expected, first = !st.has(p.id);
        const made = addMoves([{ date: iso(), product_id: p.id, units: diff, kind: first ? 'open' : 'count', expected, note: `WhatsApp: ${u.name}` }]);
        pushUndo(who, `${p.name} ginti`, () => delMoves(made.map(m => m.id)));
        if (first) return { ok: true, say: `${p.name}: ${peti(counted, p)} likh liya.` };
        return { ok: true, say: diff < 0 ? `⚠️ ${p.name} ${-diff} bottle kam hai! Hona tha ${peti(expected, p)}, mila ${peti(counted, p)}.` : diff > 0 ? `${p.name} ${diff} bottle zyada mila, stock theek kar diya.` : `${p.name} ginti barabar: ${peti(counted, p)}.` };
      }
      if (!a.product) return { ok: true, say: `${st.size} products ka stock likha hai. Kisi ka naam bataiye.` };
      const p = product(a.product);
      if (typeof p === 'string') return { ok: false, say: p };
      return { ok: true, say: st.has(p.id) ? `${p.name}: ${peti(Math.max(0, st.get(p.id)!), p)}.` : `${p.name} ka stock abhi likha nahi.` };
    }
    case 'udhaar': {
      const list = khataBalances(khata.all());
      const find = (n?: string) => list.find(k => norm(k.name) === norm(n)) ?? list.find(k => norm(n).length > 2 && norm(k.name).includes(norm(n)));
      if (a.action === 'give' || a.action === 'got') {
        if (!a.name) return { ok: false, say: 'Kiska naam?' };
        const amt = Number(a.amount);
        if (!(amt > 0)) return { ok: false, say: 'Kitne rupaye?' };
        const nm = find(a.name)?.name ?? String(a.name).trim();
        const e = khata.insert({ name: nm, date: iso(), amount_paise: Math.round(amt * 100), kind: a.action, note: 'WhatsApp' });
        pushUndo(who, `${nm} udhaar`, () => khata.remove(e.id));
        const due = khataBalances(khata.all()).find(k => norm(k.name) === norm(nm))?.due ?? 0;
        return { ok: true, say: `${nm}: ${a.action === 'give' ? 'udhaar' : 'jama'} ${rs(amt * 100)}. Ab baaki ${rs(Math.max(0, due))}.` };
      }
      if (a.action === 'balance' && a.name) {
        const k = find(a.name);
        return k ? { ok: true, say: `${k.name} ka ${rs(Math.max(0, k.due))} baaki.` } : { ok: false, say: `${a.name} udhaar khata mein nahi hai.` };
      }
      const due = list.filter(k => k.due > 0);
      return { ok: true, say: due.length ? `Kul ${rs(due.reduce((s, k) => s + k.due, 0))} udhaar baaki:\n${due.slice(0, 10).map(k => `• ${k.name}: ${rs(k.due)}`).join('\n')}` : 'Kisi ka udhaar baaki nahi.' };
    }
    case 'scheme_money': {
      const rows = claimSummary(owed(), claims.all());
      if (a.action === 'received') {
        const id = supplierId(a.supplier);
        if (!id) return { ok: false, say: 'Kis supplier se mila?' };
        const amt = Number(a.amount);
        if (!(amt > 0)) return { ok: false, say: 'Kitne rupaye mile?' };
        const c = claims.insert({ supplier_id: id, amount_paise: Math.round(amt * 100), date: iso(), note: 'WhatsApp' });
        pushUndo(who, `${supName(id)} scheme paisa`, () => claims.remove(c.id));
        const due = claimSummary(owed(), claims.all()).find(r => r.supplier_id === id)?.due ?? 0;
        return { ok: true, say: `${supName(id)} se ${rs(amt * 100)} mila. Ab ${due > 0 ? `${rs(due)} baaki` : 'kuch baaki nahi'}.` };
      }
      const due = rows.filter(r => r.due > 0 && (!a.supplier || r.supplier_id === supplierId(a.supplier)));
      return { ok: true, say: due.length ? `Scheme ka paisa baaki:\n${due.map(r => `• ${supName(r.supplier_id)}: ${rs(r.due)}`).join('\n')}` : 'Scheme ka kuch baaki nahi.' };
    }
    case 'briefing': return { ok: true, say: briefing() };
    case 'find_schemes': {
      const q = norm(a.query), today = iso();
      const live = schemes.all().filter(s => s.status === 'active' && s.end_date >= today);
      const hit = q ? live.filter(s => `${s.name} ${s.given_by} ${s.product_ids.map(id => products.get(id)?.name ?? '').join(' ')}`.toLowerCase().includes(q)) : live;
      return { ok: true, say: hit.length ? `${hit.length} scheme chal rahe:\n${hit.slice(0, 8).map(s => `• ${s.name} (${dayWord(s.end_date)} tak)`).join('\n')}` : `${a.query ?? ''} pe koi scheme nahi.` };
    }
    case 'cheapest_supplier': {
      const p = product(a.product);
      if (typeof p === 'string') return { ok: false, say: p };
      const pr = prices.all();
      const offers = suppliers.all().map(s => ({ s, r: bottleRate(pr.filter(x => x.supplier_id === s.id), p.id, s.id) })).filter(x => x.r != null).sort((x, y) => x.r! - y.r!);
      if (!offers.length) { const c = bottleRate(pr, p.id); return { ok: true, say: c ? `${p.name}: sirf central rate ${rs(c)} bottle.` : `${p.name} ka rate nahi hai.` }; }
      return { ok: true, say: `${p.name} sabse sasta: ${offers[0].s.name} ${rs(offers[0].r!)}/bottle.${offers[1] ? ` Phir ${offers[1].s.name} ${rs(offers[1].r!)}.` : ''}` };
    }
    case 'undo': {
      const step = undos.get(who)?.pop();
      if (!step) return { ok: false, say: 'Wapas karne ko kuch nahi hai.' };
      step.run();
      return { ok: true, say: `Wapas kar diya: ${step.label}.` };
    }
  }
  return { ok: false, say: 'Ye abhi WhatsApp pe nahi hota. App mein kijiye.' };
}

/** Short report: today's and yesterday's sales, low stock, money due, schemes ending, dry day, license. */
function briefing() {
  const m = moves.all(), pr = prices.all();
  const today = salesOn(m, iso()), yday = salesOn(m, addDays(iso(), -1));
  const low = lowStock(m, products.all());
  const cl = claimSummary(owed(), claims.all()).filter(r => r.due > 0);
  const kh = khataBalances(khata.all()).filter(k => k.due > 0);
  const { dry, lic } = reminders(shopInfo.get());
  const t = iso(), soon = schemes.all().filter(s => s.status === 'active' && s.end_date >= t && s.end_date <= addDays(t, 7));
  return [
    `📊 *${profile.get().shop_name || 'Dukaan'}: ${dayWord(t) === 'aaj' ? 'aaj' : t}*`,
    `Aaj bikri: ${rs(salesValue(today, pr))} (${[...today.values()].reduce((a, b) => a + b, 0)} bottle)`,
    `Kal bikri: ${rs(salesValue(yday, pr))}`,
    low.length && `Kam stock: ${low.slice(0, 4).map(x => x.p.name).join(', ')}${low.length > 4 ? ` +${low.length - 4}` : ''}`,
    cl.length && `Scheme ka paisa baaki: ${rs(cl.reduce((s, r) => s + r.due, 0))}`,
    kh.length && `Udhaar baaki: ${rs(kh.reduce((s, k) => s + k.due, 0))} (${kh.length} log)`,
    soon.length && `${soon.length} scheme is hafte khatam`,
    dry && `Dry day: ${dayWord(dry)} (${dry})`,
    lic && `License khatam: ${lic}`,
  ].filter(Boolean).join('\n');
}

// ---------- Gemini ----------
const TOOLS = [
  { name: 'record_sale', description: 'Write what was SOLD: all items in one call.', parameters: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { product: PRODUCT, cases: { type: 'number', description: 'peti / case' }, bottles: { type: 'number' } }, required: ['product'] } }, day: { type: 'string', enum: ['today', 'yesterday'] } }, required: ['items'] } },
  { name: 'stock', description: 'Stock: check one product, low list, physical count (ginti), or a PO delivery received.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['check', 'low', 'count', 'receive_po'] }, product: PRODUCT, cases: { type: 'number' }, bottles: { type: 'number' }, po_no: { type: 'number' } }, required: ['action'] } },
  { name: 'udhaar', description: 'Udhaar (credit) book: give, got (paid back), balance of one person, list.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['give', 'got', 'balance', 'list'] }, name: { type: 'string' }, amount: { type: 'number', description: 'rupees' } }, required: ['action'] } },
  { name: 'scheme_money', description: 'Scheme money suppliers owe: due, or received from a supplier.', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['due', 'received'] }, supplier: { type: 'string' }, amount: { type: 'number', description: 'rupees' } }, required: ['action'] } },
  { name: 'briefing', description: 'Shop report: sales, low stock, money due, schemes ending, dry day.', parameters: { type: 'object', properties: {} } },
  { name: 'find_schemes', description: 'Which schemes are running (for a product / brand / supplier).', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'cheapest_supplier', description: 'Which supplier gives a product cheapest.', parameters: { type: 'object', properties: { product: PRODUCT }, required: ['product'] } },
  { name: 'undo', description: 'Undo the last change this person made on WhatsApp ("galti ho gayi", "wapas karo").', parameters: { type: 'object', properties: {} } },
];
const DECL = TOOLS.map(t => ({ name: t.name, description: t.description, ...(Object.keys(t.parameters.properties).length ? { parameters: toGemini(t.parameters) } : {}) }));

function system(u: WaUser) {
  const pr = profile.get();
  const lang = pr.lang === 'marathi' ? 'Reply in simple Marathi.' : pr.lang === 'hindi' ? 'Reply in simple Hindi.' : 'Reply in short Hinglish (Roman script) like the user.';
  return `You are FreeDive AI on WhatsApp for the liquor shop "${pr.shop_name || 'the shop'}". Today is ${iso()}. You are chatting with ${u.name} (${u.role === 'owner' ? 'the OWNER' : 'STAFF: may only record sales, stock counts, deliveries and check stock / schemes'}).
Messages may be voice notes: understand Hinglish, Hindi or Marathi speech.
Use a tool for every request about the shop; never invent numbers. One message can need several tool calls (e.g. two sales = one record_sale with two items).
After tools, reply with the tool "say" text (you may join several), nothing more. ${lang} Keep WhatsApp style: short lines, bullets from the tool kept, no tables, no markdown headings.
If the message is a greeting or unclear, say in one line what you can do: bikri likhna, stock, ginti, maal aaya, udhaar, scheme paisa, report.
Never change a number the user said. Amounts are rupees ("5 hazaar" = 5000).`;
}

export async function gemini(body: object, model = process.env.WA_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite') {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY || '', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const d = await r.json();
    if (r.ok) return d;
    if (![429, 500, 503].includes(r.status) || i === 2) throw new Error(d?.error?.message || `Gemini ${r.status}`);
    fs.appendFile('data/voice-log.jsonl', JSON.stringify({ call: 'gemini', t: 0, ev: 'retry', status: r.status, model, try: i + 1 }) + '\n', () => {});
    await new Promise(res => setTimeout(res, 800 * (i + 1)));
  }
}

/** One message in, one reply out. Logged to data/voice-log.jsonl as a "wa" call. */
async function answer(m: Incoming, u: WaUser) {
  const past = history.get(u.phone) ?? [];
  const userParts: unknown[] = [];
  if (m.audio) userParts.push({ inlineData: { mimeType: m.audioMime || 'audio/ogg', data: m.audio.toString('base64') } });
  if (m.text) userParts.push({ text: m.text });
  const contents: { role: string; parts: unknown[] }[] = [...past, { role: 'user', parts: userParts }];
  const says: string[] = [];
  for (let round = 0; round < 4; round++) {
    const d = await gemini({ systemInstruction: { parts: [{ text: system(u) }] }, contents, tools: [{ functionDeclarations: DECL }], generationConfig: { temperature: 0.2 } });
    const parts: any[] = d?.candidates?.[0]?.content?.parts ?? [];
    const calls = parts.filter(p => p.functionCall);
    if (!calls.length) {
      const text = parts.map(p => p.text ?? '').join('').trim() || says.join('\n') || 'Samjha nahi, phir se boliye.';
      // Keep only plain text in memory (voice notes become "[voice note]").
      past.push({ role: 'user', parts: [{ text: m.text ?? '[voice note]' }] }, { role: 'model', parts: [{ text }] });
      history.set(u.phone, past.slice(-12));
      return text;
    }
    contents.push({ role: 'model', parts });
    const responses = [];
    for (const c of calls) {
      const out = await runTool(c.functionCall.name, c.functionCall.args ?? {}, u).catch(e => ({ ok: false, say: `Gadbad: ${(e as Error).message}` }));
      says.push(out.say);
      log({ ev: 'tool', name: c.functionCall.name, args: c.functionCall.args, say: out.say });
      responses.push({ functionResponse: { name: c.functionCall.name, response: out } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  return says.join('\n');
}

/** Rejects if p takes longer than ms, so one stuck WhatsApp or Gemini call never blocks the queue. */
const limit = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(`timed out after ${ms / 1000}s`)), ms))]);

let call = '';
function log(e: object) {
  fs.appendFile('data/voice-log.jsonl', JSON.stringify({ call, t: 0, ...e }) + '\n', () => {});
}

/** Entry point from whatsapp.ts: allowed senders only, one message at a time per sender, max 40 an hour. */
export function handleWhatsApp(m: Incoming) {
  const u = whoIs(m.phone);
  if (!u) return; // not on the list: stay silent, it may be a customer or a friend
  const now = Date.now(), r = (recent.get(u.phone) ?? []).filter(t => now - t < 3_600_000);
  if (r.length >= 40) return;
  recent.set(u.phone, [...r, now]);
  const prev = queue.get(u.phone) ?? Promise.resolve();
  const next = prev.then(async () => {
    call = `wa-${u.phone.slice(-4)}`;
    log({ ev: 'you', via: 'whatsapp', who: u.name, text: m.text ?? '[voice note]' });
    void limit(waTyping(m.jid), 3000).catch(() => {}); // typing dots are nice-to-have: never wait on them
    try {
      const text = await limit(answer(m, u), 45_000);
      log({ ev: 'ai', via: 'whatsapp', text });
      await limit(waReply(m.jid, text), 15_000);
    } catch (e) {
      const msg = (e as Error).message;
      console.warn('WA AI:', msg); log({ ev: 'error', via: 'whatsapp', jid: m.jid, error: msg });
      await limit(waReply(m.jid, 'Abhi jawab nahi de paya, thodi der mein phir bhejiye.'), 15_000).catch(() => {});
    } finally { void limit(waTyping(m.jid, false), 3000).catch(() => {}); }
  });
  queue.set(u.phone, next.catch(() => {}));
}

/** "Yahan try karo" in Settings: same AI and tools as WhatsApp, as the owner or a listed staff member. */
export async function tryChat(text: string, asPhone?: string) {
  const pr = profile.get();
  const u: WaUser = (asPhone && pr.wa_allowed.find(x => x.phone === asPhone)) || { name: pr.owner_name || 'Owner', phone: 'site-test', role: 'owner' };
  call = 'wa-try';
  log({ ev: 'you', via: 'whatsapp-try', who: u.name, text });
  const reply = await answer({ jid: '', phone: u.phone, name: u.name, text }, u);
  log({ ev: 'ai', via: 'whatsapp-try', text: reply });
  return reply;
}
