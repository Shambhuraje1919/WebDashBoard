// New owner setup: progress, and the fill_profile tool the voice calls after each answer.
import { create } from 'zustand';
import { api, auth } from './api';
import { useStore } from './store';
import { onboardTurn, nextStep, STEPS, onboardGreeting, type OnboardArgs, type StepKey } from '../domain/onboard';

const KEY = 'fd-onboard';
const saved = (): StepKey[] => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };

export const useOnboard = create<{ done: StepKey[]; say: string; finished: boolean }>(() => ({ done: saved(), say: '', finished: false }));

/** Sign-up already asked the name: start from the shop name. */
export function startOnboarding() {
  const name = useStore.getState().profile.owner_name;
  if (name && !useOnboard.getState().done.length) useOnboard.setState({ done: ['owner_name'] });
}

/** The question on screen now (before the voice starts too). */
export const currentQuestion = () => {
  const s = useOnboard.getState();
  const name = useStore.getState().profile.owner_name;
  const fresh = !s.done.length || (s.done.length === 1 && s.done[0] === 'owner_name' && !!name);
  return s.say || (fresh ? onboardGreeting(s.done.length ? name : '') : nextStep(s.done)?.q ?? '');
};
export const progress = () => ({ n: useOnboard.getState().done.length, of: STEPS.length });

/** Finished or skipped: remember it on the server and leave setup (App listens for the event). */
export async function finishOnboarding() {
  useOnboard.setState({ finished: true });
  localStorage.removeItem(KEY);
  await auth.onboarded().catch(() => {});
  setTimeout(() => window.dispatchEvent(new Event('fd-onboarded')), 2500); // time to read the last line
}

export async function fillProfile(a: OnboardArgs) {
  const r = onboardTurn(a, useOnboard.getState().done);
  if (Object.keys(r.patch).length) {
    const p = await api.profile.set(r.patch);
    useStore.setState({ profile: p });
  }
  localStorage.setItem(KEY, JSON.stringify(r.done));
  useOnboard.setState({ done: r.done, say: r.say });
  if (r.finished) void finishOnboarding();
  return { ok: true, say: r.say, ...(r.finished ? { done: 'Setup finished. Say the say line and nothing else.' } : {}) };
}
