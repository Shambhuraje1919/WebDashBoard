import { useEffect, useState, type FormEvent } from 'react';
import { Zap } from 'lucide-react';
import { auth, type User } from '../utils/api';
import { ThemeToggle } from '../components/ThemeToggle';

export function Login({ onIn }: { onIn: (u: User) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);

  // Retry until the API answers (it may be restarting), so the demo button never silently disappears.
  useEffect(() => {
    let stop = false, timer = 0;
    const load = (wait: number) => auth.config().then(c => !stop && setDemo(c.demo)).catch(() => {
      if (!stop) timer = window.setTimeout(() => load(Math.min(wait * 2, 5000)), wait);
    });
    load(500);
    return () => { stop = true; clearTimeout(timer); };
  }, []);

  async function run(fn: () => Promise<{ user: User }>) {
    setBusy(true); setError(null);
    try { onIn((await fn()).user); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); run(() => auth.login(username, password)); };

  return (
    <div className="login">
      <ThemeToggle className="login-theme" />
      <form className="card login-card" onSubmit={submit}>
        <div className="logo lg">F</div>
        <h1>FreeDive AI</h1>
        <p className="muted small">Bas boliye, dukaan ka kaam ho jayega. Sign in to continue.</p>

        <label className="lbl">Username
          <input className="inp" autoComplete="username" autoCapitalize="none" value={username} onChange={e => setUsername(e.target.value)} required />
        </label>
        <label className="lbl">Password
          <input className="inp" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        </label>

        {error && <p className="err small" role="alert">{error}</p>}

        <button className="btn primary full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>

        {demo && (
          <>
            <div className="or"><span>or</span></div>
            <button type="button" className="btn full demo" disabled={busy} onClick={() => run(auth.demo)}>
              <Zap size={16} /> Demo login
            </button>
          </>
        )}
      </form>
    </div>
  );
}
