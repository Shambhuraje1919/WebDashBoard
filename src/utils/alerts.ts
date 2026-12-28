// Scheme expiry alerts: shared by the banner, the voice tool and the call greeting.
import { useStore } from './store';
import type { Scheme } from '../domain/types';

const iso = (d: Date) => d.toISOString().slice(0, 10);
export const daysLeft = (end: string) => Math.round((new Date(end + 'T00:00:00').getTime() - new Date(iso(new Date()) + 'T00:00:00').getTime()) / 86_400_000);

/** Active schemes that end within `days` days (today included), soonest first. */
export function expiring(days = 7, schemes: Scheme[] = useStore.getState().schemes): Scheme[] {
  const today = iso(new Date()), last = iso(new Date(Date.now() + days * 86_400_000));
  return schemes.filter(s => s.status === 'active' && s.end_date >= today && s.end_date <= last).sort((a, b) => a.end_date.localeCompare(b.end_date));
}

export const whenWord = (end: string) => { const d = daysLeft(end); return d <= 0 ? 'aaj' : d === 1 ? 'kal' : `${d} din mein`; };

/** Opening line of a voice call. Mentions expiring schemes once a day, so it never nags. */
export function greetingNote() {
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
