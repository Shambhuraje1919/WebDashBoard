// Owner profile and app look: shared by server (voice prompt, voice) and browser (Settings page).
export type Lang = 'hinglish' | 'hindi' | 'marathi';
export type OrbColor = 'aurora' | 'ocean' | 'sunset' | 'emerald' | 'gold' | 'rose';
export type OrbSize = 's' | 'm' | 'l';
/** A person allowed to use the WhatsApp AI. phone: 10 digits. staff: sales, stock and deliveries only. */
export interface WaUser { name: string; phone: string; role: 'owner' | 'staff' }
export interface Profile {
  owner_name: string; shop_name: string; phone: string; city: string;
  whatsapp: string; email: string; photo: string; // photo: small JPEG data URL
  address: string; pincode: string; state: string; shop_type: string; open_time: string; close_time: string;
  license_type: string; gstin: string; pan: string; upi: string;
  wa_ai: boolean; // WhatsApp AI on/off
  wa_allowed: WaUser[]; // who may talk to the AI on WhatsApp
  lang: Lang; voice: string;
  robot: number; // robot colour on her voice: 0 Normal, 0.3 Light, 0.6 Medium, 1 Strong
  orb: { color: OrbColor; size: OrbSize; ring: boolean };
}
export const DEFAULT_PROFILE: Profile = {
  owner_name: '', shop_name: '', phone: '', city: '',
  whatsapp: '', email: '', photo: '', address: '', pincode: '', state: 'Maharashtra', shop_type: 'Wine shop', open_time: '10:00', close_time: '22:30',
  license_type: '', gstin: '', pan: '', upi: '',
  wa_ai: true, wa_allowed: [],
  lang: 'hinglish', voice: 'Aoede', robot: 0, orb: { color: 'aurora', size: 'm', ring: true },
};
/** Gemini Live voices: label shown to the owner. male = an aadmi voice (the Female / Male switch). */
export const VOICES: { id: string; label: string }[] = [
  { id: 'Aoede', label: 'Aoede (aurat, shaant)' }, { id: 'Kore', label: 'Kore (aurat, saaf)' }, { id: 'Leda', label: 'Leda (aurat, jawan)' },
  { id: 'Zephyr', label: 'Zephyr (aurat, tez)' }, { id: 'Puck', label: 'Puck (aadmi, khush)' }, { id: 'Charon', label: 'Charon (aadmi, gehra)' },
  { id: 'Fenrir', label: 'Fenrir (aadmi, josh)' }, { id: 'Orus', label: 'Orus (aadmi, pakka)' },
];
/** Female / Male switch: is this an aadmi voice, and the voice each side starts on. */
export const isMaleVoice = (id: string) => !!VOICES.find(v => v.id === id)?.label.includes('aadmi');
export const DEFAULT_VOICE = { female: 'Aoede', male: 'Puck' } as const;
export const LANGS: { id: Lang; label: string; native: string }[] = [
  { id: 'hinglish', label: 'Hinglish', native: 'Hinglish' }, { id: 'hindi', label: 'Hindi', native: 'हिंदी' }, { id: 'marathi', label: 'Marathi', native: 'मराठी' },
];
export const ORB_COLORS: { id: OrbColor; label: string; hue: number }[] = [
  { id: 'aurora', label: 'Aurora', hue: 0 }, { id: 'ocean', label: 'Samundar', hue: -45 }, { id: 'emerald', label: 'Hara', hue: -90 },
  { id: 'sunset', label: 'Sham', hue: 150 }, { id: 'gold', label: 'Sona', hue: -170 }, { id: 'rose', label: 'Gulabi', hue: 60 },
];

export const SHOP_TYPES = ['Wine shop', 'Beer shop', 'Country liquor', 'Bar / Restaurant', 'Wholesale', 'Other'];
export const LICENSE_TYPES = ['FL-II (wine shop)', 'CL-III (country liquor)', 'FL/BR-II (beer shop)', 'FL-III (bar)', 'FL-I (wholesale)', 'Other'];
export const STATES = ['Maharashtra', 'Goa', 'Karnataka', 'Telangana', 'Andhra Pradesh', 'Tamil Nadu', 'Kerala', 'Madhya Pradesh', 'Chhattisgarh',
  'Gujarat', 'Rajasthan', 'Uttar Pradesh', 'Uttarakhand', 'Delhi', 'Haryana', 'Punjab', 'Himachal Pradesh', 'Jammu and Kashmir', 'West Bengal',
  'Odisha', 'Jharkhand', 'Assam', 'Sikkim', 'Other'];

/** Clean a PATCH body into a valid profile. */
export function mergeProfile(cur: Profile, b: any): Profile {
  const s = (v: unknown, n = 80) => String(v ?? '').trim().slice(0, n);
  const next: Profile = { ...cur, orb: { ...cur.orb } };
  for (const k of ['owner_name', 'shop_name', 'city'] as const) if (b?.[k] !== undefined) next[k] = s(b[k]);
  if (b?.phone !== undefined) next.phone = String(b.phone).replace(/\D/g, '').slice(-10);
  if (b?.whatsapp !== undefined) next.whatsapp = String(b.whatsapp).replace(/\D/g, '').slice(-10);
  if (b?.pincode !== undefined) next.pincode = String(b.pincode).replace(/\D/g, '').slice(0, 6);
  for (const k of ['email', 'address', 'state', 'shop_type', 'license_type'] as const) if (b?.[k] !== undefined) next[k] = s(b[k], 200);
  if (b?.gstin !== undefined) next.gstin = s(b.gstin, 15).toUpperCase().replace(/\s/g, '');
  if (b?.pan !== undefined) next.pan = s(b.pan, 10).toUpperCase().replace(/\s/g, '');
  if (b?.upi !== undefined) next.upi = s(b.upi, 60).replace(/\s/g, '').toLowerCase();
  for (const k of ['open_time', 'close_time'] as const) if (b?.[k] !== undefined && /^(\d{2}:\d{2})?$/.test(b[k])) next[k] = b[k];
  if (typeof b?.wa_ai === 'boolean') next.wa_ai = b.wa_ai;
  if (Array.isArray(b?.wa_allowed)) next.wa_allowed = b.wa_allowed
    .map((u: any) => ({ name: s(u?.name, 40), phone: String(u?.phone ?? '').replace(/\D/g, '').slice(-10), role: u?.role === 'owner' ? 'owner' as const : 'staff' as const }))
    .filter((u: WaUser) => /^[6-9]\d{9}$/.test(u.phone)).slice(0, 20);
  if (b?.photo !== undefined && (b.photo === '' || (/^data:image\/(jpeg|png|webp);base64,/.test(b.photo) && b.photo.length < 400_000))) next.photo = b.photo;
  if (LANGS.some(l => l.id === b?.lang)) next.lang = b.lang;
  if (VOICES.some(v => v.id === b?.voice)) next.voice = b.voice;
  if ([0, 0.3, 0.6, 1].includes(b?.robot)) next.robot = b.robot;
  if (ORB_COLORS.some(c => c.id === b?.orb?.color)) next.orb.color = b.orb.color;
  if (['s', 'm', 'l'].includes(b?.orb?.size)) next.orb.size = b.orb.size;
  if (typeof b?.orb?.ring === 'boolean') next.orb.ring = b.orb.ring;
  return next;
}
