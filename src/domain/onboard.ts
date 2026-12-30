// New owner setup by voice. The app decides which question comes next; the AI only hears the answer
// and passes the values to fill_profile. Same file in the website and the mobile app.
import type { Profile } from './profile';

export const STEPS = [
  { key: 'owner_name', label: 'Aapka naam', q: 'Aapka poora naam kya hai?' },
  { key: 'shop_name', label: 'Dukaan ka naam', q: 'Aapki dukaan ka naam kya hai?' },
  { key: 'city', label: 'Shehar', q: 'Dukaan kis shehar mein hai?' },
  { key: 'phone', label: 'Mobile', q: 'Aapka 10 ank ka mobile number boliye.' },
  { key: 'address', label: 'Pata', q: 'Dukaan ka pata boliye: area aur landmark.' },
  { key: 'pincode', label: 'Pincode', q: 'Pincode kya hai?' },
  { key: 'license_type', label: 'License', q: 'License kaunsa hai? Jaise FL-2 wine shop, beer shop ya CL-3.' },
  { key: 'gstin', label: 'GST number', q: 'GST number hai? Ho to boliye, nahi to "skip" boliye.', optional: true },
  { key: 'upi', label: 'UPI ID', q: 'Aapki UPI ID boliye, udhaar ki yaad ke liye. Nahi to "skip" boliye.', optional: true },
] as const;

export type StepKey = (typeof STEPS)[number]['key'];
export const STEP_KEYS = STEPS.map(s => s.key) as StepKey[];

/** First line: by name when sign-up already gave it (then the name question is skipped). */
export const onboardGreeting = (name = '') => name
  ? `Namaste ${name.split(/\s+/)[0]} ji! Main FreeDive AI hoon. Chaliye, do minute mein aapki dukaan set karte hain. ${STEPS[1].q}`
  : `Namaste! Main FreeDive AI hoon. Chaliye, do minute mein aapki dukaan set karte hain. ${STEPS[0].q}`;
export const nextStep = (done: readonly string[]) => STEPS.find(s => !done.includes(s.key)) ?? null;

/** A clean value for the profile, or what to tell the owner. */
export function checkValue(key: StepKey, raw: unknown): { value: string } | { error: string } {
  const s = String(raw ?? '').trim();
  switch (key) {
    case 'phone': {
      let d = s.replace(/\D/g, '');
      if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
      if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
      return /^[6-9]\d{9}$/.test(d) ? { value: d } : { error: 'Mobile number 10 ank ka hona chahiye. Phir se boliye.' };
    }
    case 'pincode': {
      const d = s.replace(/\D/g, '');
      return /^[1-9]\d{5}$/.test(d) ? { value: d } : { error: 'Pincode 6 ank ka hota hai. Phir se boliye.' };
    }
    case 'gstin': {
      const g = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return /^\d{2}[A-Z0-9]{13}$/.test(g) ? { value: g } : { error: 'GST number 15 akshar ka hota hai. Phir se boliye, ya "skip" boliye.' };
    }
    case 'upi': {
      const u = s.toLowerCase().replace(/\s*\(at\)\s*|\s+(?:at the rate(?: of)?|at)\s+/g, '@').replace(/\s+/g, ''); // "naam at the rate ybl"
      return /^[\w.-]{2,}@[a-z]{2,}$/.test(u) ? { value: u } : { error: 'UPI ID mein @ hota hai, jaise naam@ybl. Phir se boliye.' };
    }
    default:
      return s.length >= 2 ? { value: s.slice(0, key === 'address' ? 200 : 80) } : { error: 'Thoda saaf boliye, phir se.' };
  }
}

export interface OnboardArgs extends Partial<Record<StepKey, string>> { skip?: boolean; finish?: boolean }
export interface OnboardResult { patch: Partial<Profile>; done: StepKey[]; say: string; finished: boolean; step: StepKey | null }

/** One answer from the owner: save the good values, move to the next question, or ask again. */
export function onboardTurn(a: OnboardArgs, doneBefore: readonly StepKey[]): OnboardResult {
  const done = [...doneBefore];
  const patch: Partial<Profile> = {};
  if (a.finish) return { patch, done, finished: true, step: null, say: 'Koi baat nahi, baaki baad mein Settings mein bhar lijiye. Chaliye shuru karte hain!' };
  let error = '';
  for (const key of STEP_KEYS) {
    if (a[key] === undefined || a[key] === null || String(a[key]).trim() === '') continue;
    const r = checkValue(key, a[key]);
    if ('error' in r) { error ||= r.error; continue; }
    (patch as Record<string, string>)[key] = r.value;
    if (!done.includes(key)) done.push(key);
  }
  if (patch.phone) patch.whatsapp = patch.phone; // WhatsApp = the same number unless changed in Settings
  const current = nextStep(doneBefore);
  if (a.skip && !Object.keys(patch).length && current) done.push(current.key);
  const next = nextStep(done);
  const ACKS = ['Likh liya.', 'Badhiya, note kar liya.', 'Ji, ho gaya.', 'Bahut achha.'];
  const ack = patch.owner_name ? `Namaste ${patch.owner_name.split(/\s+/)[0]} ji!` : Object.keys(patch).length ? ACKS[done.length % ACKS.length] : a.skip ? 'Chaliye, aage.' : '';
  if (error) return { patch, done, finished: false, step: next?.key ?? null, say: [ack, error].filter(Boolean).join(' ') };
  if (!next) return { patch, done, finished: true, step: null, say: `${ack} Sab ho gaya! Ab aap FreeDive use kar sakte hain.`.trim() };
  return { patch, done, finished: false, step: next.key, say: [ack, next.q].filter(Boolean).join(' ') };
}
