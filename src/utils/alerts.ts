// Scheme expiry alerts: shared by the banner, the voice tool and the call greeting.
import { useStore } from './store';
import type { Scheme } from '../domain/types';
import { CASHBOOK_ONLY } from '../domain/mode';

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const daysLeft = (end: string) => Math.round((new Date(end + 'T00:00:00').getTime() - new Date(iso(new Date()) + 'T00:00:00').getTime()) / 86_400_000);

/** Active schemes that end within `days` days (today included), soonest first. */
export function expiring(days = 7, schemes: Scheme[] = useStore.getState().schemes): Scheme[] {
  const today = iso(new Date()), last = iso(new Date(Date.now() + days * 86_400_000));
  return schemes.filter(s => s.status === 'active' && s.end_date >= today && s.end_date <= last).sort((a, b) => a.end_date.localeCompare(b.end_date));
}

export const whenWord = (end: string) => { const d = daysLeft(end); return d <= 0 ? 'aaj' : d === 1 ? 'kal' : `${d} din mein`; };

/** Opening line of a voice call. First call of the day: a short morning report (sales, stock,
 *  money due, dry day). Otherwise expiring schemes once a day, so it never nags. */
export async function greetingNote() {
  const lang = useStore.getState().profile.lang;
  const note = await greetingBase();
  if (lang === 'hinglish') return note;
  // Speak the opening line in the owner's language too (the quoted line is Hinglish).
  const said = note.match(/"(.*)"/)?.[1] ?? 'Haan ji, boliye?';
  return lang === 'marathi'
    ? `Say this in Marathi only (same meaning, nothing added; "Haan ji, boliye?" = "हो, बोला?"): "${said}"`
    : `Say this in simple Hindi only (same meaning, nothing added; "Haan ji, boliye?" = "जी, बोलिए?"): "${said}"`;
}

async function greetingBase() {
  // Cash book: just the short hello. The shop report (stock, schemes, money due) is for the full app.
  if (CASHBOOK_ONLY) return 'Say exactly: "Haan ji, boliye?" Nothing else.';
  const bkey = 'brief-said', bday = iso(new Date());
  if (typeof localStorage !== 'undefined' && localStorage.getItem(bkey) !== bday && useStore.getState().shop) {
    const { briefingText } = await import('./voice/shopTools');
    const brief = await briefingText(false);
    localStorage.setItem(bkey, bday);
    if (!brief.startsWith('Sab theek')) { localStorage.setItem('expiry-said', bday); return `Say exactly: "Namaste ji. ${brief} Boliye?" Nothing else.`; }
  }
  const soon = expiring(7);
  const key = 'expiry-said', today = iso(new Date());
  let say = 'Haan ji, boliye?';
  if (soon.length && typeof localStorage !== 'undefined' && localStorage.getItem(key) !== today) {
    localStorage.setItem(key, today);
    say = soon.length === 1
      ? `Haan ji. ${soon[0].name} ${whenWord(soon[0].end_date)} khatam ho raha hai. Boliye?`
      : `Haan ji. ${soon.length} scheme is hafte khatam ho rahe hain. Boliye?`;
  }
  return `Say exactly: "${say}" Nothing else.`;
}
