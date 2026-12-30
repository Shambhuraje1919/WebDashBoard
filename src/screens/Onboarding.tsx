import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Orb } from '../components/Orb';
import { rt } from '../utils/realtime';
import { api } from '../utils/api';
import { useStore } from '../utils/store';
import { voiceMode } from '../utils/voice/mode';
import { audioReady } from '../utils/audioUnlock';
import { useOnboard, currentQuestion, finishOnboarding, startOnboarding } from '../utils/onboard';
import { STEPS, nextStep, checkValue, type StepKey } from '../domain/onboard';

/**
 * New owner setup: she asks one question at a time, fills the answer in, and moves on.
 * Every field can also be typed. "Baad mein" leaves setup; the rest can be filled in Settings.
 */
export function Onboarding({ name, onDone }: { name: string; onDone: () => void }) {
  const profile = useStore(s => s.profile);
  const lastYou = useStore(s => [...s.lines].reverse().find(l => l.who === 'you')?.text);
  const voice = useStore(s => s.voice);
  const { done, say, finished } = useOnboard();
  const [edit, setEdit] = useState<Partial<Record<StepKey, string>>>({});
  const [err, setErr] = useState<string | null>(null);
  const step = nextStep(done);

  useEffect(() => {
    voiceMode.onboard = true; rt.forgetToken(); rt.prefetch();
    window.addEventListener('fd-onboarded', onDone);
    return () => { window.removeEventListener('fd-onboarded', onDone); rt.stop(); voiceMode.onboard = false; rt.forgetToken(); };
  }, [onDone]);

  // She starts by herself: greets, asks the first question and listens. Browsers allow sound/mic only after a
  // click on the page (the sign-up button counts); after a reload the owner taps the orb instead.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (audioReady() && !rt.connected && !useOnboard.getState().finished) void rt.start();
    }, 700); // after the onboarding token is fetched
    return () => clearTimeout(t);
  }, []);
  useEffect(startOnboarding, [profile.owner_name]); // name known (from sign-up) = skip that question

  async function saveTyped(key: StepKey) {
    const raw = edit[key];
    if (raw === undefined || raw === String(profile[key] ?? '')) return;
    const r = checkValue(key, raw);
    if ('error' in r) { setErr(r.error); return; }
    setErr(null);
    useStore.setState({ profile: await api.profile.set({ [key]: r.value, ...(key === 'phone' ? { whatsapp: r.value } : {}) }) });
    const nd = done.includes(key) ? done : [...done, key];
    useOnboard.setState({ done: nd, say: '' });
    // Typed the field she is asking about: she says so and asks the next question (not the old one again).
    if (rt.connected && step?.key === key) {
      const nx = nextStep(nd);
      rt.note(`Say exactly: "Likh liya. ${nx ? nx.q : 'Sab bhar gaya! Ab Ho gaya dabaiye.'}"`);
    }
  }

  const shown = say || currentQuestion();
  return (
    <div className="onboard">
      <section className="card onboard-voice">
        <p className="muted small">Namaste {name.split(/\s+/)[0]} ji · {done.length} / {STEPS.length}</p>
        <div className="onboard-bar"><span style={{ width: `${(done.length / STEPS.length) * 100}%` }} /></div>
        <Orb />
        {voice === 'off' && !finished && <p className="muted small center">Orb dabaiye, phir jawab boliye.</p>}
        <p className="onboard-q" aria-live="polite">{shown}</p>
        {lastYou && voice !== 'off' && <p className="muted center">Aapne kaha: “{lastYou}”</p>}
      </section>

      <section className="card onboard-form">
        <h2>Aapki dukaan</h2>
        {STEPS.map(s => (
          <label key={s.key} className={`lbl onboard-row ${step?.key === s.key ? 'now' : ''}`}>
            <span>{s.label}{'optional' in s ? ' (optional)' : ''} {done.includes(s.key) && <Check size={14} className="ok" />}</span>
            <input className="inp" value={edit[s.key] ?? String(profile[s.key] ?? '')} inputMode={s.key === 'phone' || s.key === 'pincode' ? 'numeric' : undefined}
              onChange={e => setEdit({ ...edit, [s.key]: e.target.value })} onBlur={() => saveTyped(s.key)} />
          </label>
        ))}
        {err && <p className="err small" role="alert">{err}</p>}
        <div className="onboard-actions">
          <button className="btn ghost" onClick={() => finishOnboarding()}>Baad mein karenge</button>
          <button className="btn primary" disabled={!!step && !('optional' in step)} onClick={() => finishOnboarding()}>Ho gaya</button>
        </div>
      </section>
    </div>
  );
}
