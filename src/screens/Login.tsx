import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, FlaskConical, Zap } from 'lucide-react';
import { auth, type User } from '../utils/api';
import { ThemeToggle } from '../components/ThemeToggle';
import { unlockAudio } from '../utils/audioUnlock';

type Cfg = { demo: boolean; demo_until?: string; signup?: boolean; beta?: boolean };
const day = (d?: string) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

/** Sign in, create the shop's first (owner) account, or try the demo while it lasts. */
export function Login({ onIn }: { onIn: (u: User) => void }) {
  const [cfg, setCfg] = useState<Cfg>({ demo: false });
  const [mode, setMode] = useState<'in' | 'up' | 'beta'>('in');
  const [f, setF] = useState({ name: '', username: '', password: '', code: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  // Retry until the API answers (it may be restarting), so the buttons never silently disappear.
  useEffect(() => {
    let stop = false, timer = 0;
    const load = (wait: number) => auth.config().then(c => !stop && setCfg(c)).catch(() => {
      if (!stop) timer = window.setTimeout(() => load(Math.min(wait * 2, 5000)), wait);
    });
    load(500);
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  async function run(fn: () => Promise<{ user: User }>) {
    unlockAudio(); // inside the click: onboarding can then speak and listen without another tap
    setBusy(true); setError(null);
    try { onIn((await fn()).user); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(() => (mode === 'in' ? auth.login(f.username, f.password) : mode === 'beta' ? auth.beta(f.name) : auth.signup(f)));
  };
  const beta = mode === 'beta';
  const up = mode === 'up' || beta; // beta shows the same new-account form, minus login details

  return (
    <div className="login">
      <ThemeToggle className="login-theme" />
      <form className="card login-card" onSubmit={submit}>
        <div className="logo lg">F</div>
        <h1>FreeDive AI</h1>
        <p className="muted small">Bas boliye, dukaan ka kaam ho jayega.</p>

        {beta && <p className="beta-note small"><FlaskConical size={14} /> Beta: naye user ki tarah dekhiye. Asli dukaan ki details nahi badlengi.</p>}

        {cfg.signup && !beta && (
          <div className="seg login-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={!up} className={!up ? 'on' : ''} onClick={() => { setMode('in'); setError(null); }}>Sign in</button>
            <button type="button" role="tab" aria-selected={up} className={up ? 'on' : ''} onClick={() => { setMode('up'); setError(null); }}>Naya account</button>
          </div>
        )}

        {up && (
          <label className="lbl">Aapka naam
            <input className="inp" autoComplete="name" value={f.name} onChange={set('name')} placeholder="Ramesh Patil" required />
          </label>
        )}
        {!beta && <>
        <label className="lbl">Username
          <input className="inp" autoComplete="username" autoCapitalize="none" value={f.username} onChange={set('username')}
            placeholder={up ? 'mobile number ya naam' : ''} required />
        </label>
        <label className="lbl">Password
          <span className="pw">
            <input className="inp" type={show ? 'text' : 'password'} autoComplete={up ? 'new-password' : 'current-password'}
              minLength={up ? 6 : undefined} value={f.password} onChange={set('password')} required />
            <button type="button" className="icon-btn pw-eye" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
          {up && <span className="muted small">Kam se kam 6 akshar.</span>}
        </label>
        </>}
        {up && !beta && (
          <label className="lbl">Setup code
            <input className="inp" autoComplete="off" autoCapitalize="none" value={f.code} onChange={set('code')} required />
            <span className="muted small">FreeDive team se mila code.</span>
          </label>
        )}

        {error && <p className="err small" role="alert">{error}</p>}

        <button className="btn primary full" disabled={busy}>
          {busy ? (up ? 'Account ban raha hai…' : 'Signing in…') : beta ? 'Beta shuru karein' : up ? 'Account banaiye' : 'Sign in'}
        </button>

        {cfg.demo && !up && (
          <>
            <div className="or"><span>or</span></div>
            <button type="button" className="btn full demo" disabled={busy} onClick={() => run(auth.demo)}>
              <Zap size={16} /> Demo login
            </button>
            {cfg.beta && (
              <button type="button" className="btn full ghost" disabled={busy} onClick={() => { setMode('beta'); setError(null); }}>
                <FlaskConical size={16} /> Beta: naye user ki tarah dekhein
              </button>
            )}
            {cfg.demo_until && <p className="muted small center">Demo aur Beta {day(cfg.demo_until)} tak.</p>}
          </>
        )}
        {beta && <button type="button" className="btn ghost full" onClick={() => setMode('in')}>Wapas Sign in</button>}
      </form>
    </div>
  );
}
