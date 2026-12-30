// PCM16 16 kHz mono → Ogg/Opus file (≈ 3 KB per second instead of 32 KB for WAV), using the browser's own
// encoder (WebCodecs). Gemini accepts audio/ogg. Returns null when the phone cannot encode: the caller sends WAV.

const RATE = 16000;
const PRE_SKIP = 312; // encoder look-ahead at 48 kHz (libopus default), written in the Opus header

export async function toOggOpus(chunks: Int16Array[]): Promise<Uint8Array | null> {
  const AE = (globalThis as any).AudioEncoder, AD = (globalThis as any).AudioData;
  if (!AE || !AD) return null;
  const config = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1, bitrate: 24000 };
  try { if (!(await AE.isConfigSupported(config)).supported) return null; } catch { return null; }

  const packets: { data: Uint8Array; samples48: number }[] = [];
  let failed = false;
  const enc = new AE({
    output: (c: any) => { const d = new Uint8Array(c.byteLength); c.copyTo(d); packets.push({ data: d, samples48: Math.round((c.duration ?? 20000) * 48 / 1000) }); },
    error: () => { failed = true; },
  });
  enc.configure(config);
  let ts = 0;
  for (const c of chunks) {
    const ad = new AD({ format: 's16', sampleRate: RATE, numberOfFrames: c.length, numberOfChannels: 1, timestamp: ts, data: c });
    enc.encode(ad); ad.close();
    ts += Math.round(c.length / RATE * 1e6);
  }
  try { await enc.flush(); } catch { failed = true; }
  enc.close();
  if (failed || !packets.length) return null;
  return mux(packets);
}

/** Ogg container: OpusHead page, OpusTags page, then audio pages (one packet per page keeps it simple). */
function mux(packets: { data: Uint8Array; samples48: number }[]) {
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Uint8Array[] = [];
  let seq = 0, granule = 0;
  const head = new Uint8Array(19);
  head.set([...'OpusHead'].map(c => c.charCodeAt(0)));
  const hv = new DataView(head.buffer);
  head[8] = 1; head[9] = 1; hv.setUint16(10, PRE_SKIP, true); hv.setUint32(12, RATE, true); hv.setInt16(16, 0, true); head[18] = 0;
  pages.push(page(head, 0, serial, seq++, 0x02));
  const vendor = 'freedive';
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set([...'OpusTags'].map(c => c.charCodeAt(0)));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set([...vendor].map(c => c.charCodeAt(0)), 12);
  pages.push(page(tags, 0, serial, seq++, 0));
  packets.forEach((p, i) => {
    granule += p.samples48;
    pages.push(page(p.data, granule, serial, seq++, i === packets.length - 1 ? 0x04 : 0));
  });
  const out = new Uint8Array(pages.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of pages) { out.set(p, o); o += p.length; }
  return out;
}

function page(body: Uint8Array, granule: number, serial: number, seq: number, flags: number) {
  const segs: number[] = [];
  let n = body.length;
  while (n >= 255) { segs.push(255); n -= 255; }
  segs.push(n);
  const p = new Uint8Array(27 + segs.length + body.length);
  const v = new DataView(p.buffer);
  p.set([0x4f, 0x67, 0x67, 0x53]); // "OggS"
  p[4] = 0; p[5] = flags;
  v.setUint32(6, granule >>> 0, true); v.setUint32(10, Math.floor(granule / 2 ** 32), true);
  v.setUint32(14, serial, true); v.setUint32(18, seq, true); v.setUint32(22, 0, true);
  p[26] = segs.length; p.set(segs, 27); p.set(body, 27 + segs.length);
  v.setUint32(22, crc(p), true);
  return p;
}

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; }
  return t;
})();
function crc(d: Uint8Array) {
  let c = 0;
  for (let i = 0; i < d.length; i++) c = ((c << 8) ^ TABLE[((c >>> 24) ^ d[i]) & 0xff]) >>> 0;
  return c >>> 0;
}
