import { useEffect, useState } from 'react';
import { Mic, List, ShoppingCart, Package, LogOut } from 'lucide-react';
import { CreateScheme } from './screens/CreateScheme';
import { Schemes } from './screens/Schemes';
import { PurchaseOrder } from './screens/PurchaseOrder';
import { Catalog } from './screens/Catalog';
import { Login } from './screens/Login';
import { VoiceDock } from './components/VoiceDock';
import { CameraSheet } from './components/CameraSheet';
import { ShareSheet } from './components/ShareSheet';
import { ExpiryBanner } from './components/ExpiryBanner';
import { useStore, type Screen } from './utils/store';
import { auth, refreshData, type User } from './utils/api';
import { rt } from './utils/realtime';
import { startLive, stopLive } from './utils/live';
import { startSfx } from './utils/voice/sfx';
import { ThemeToggle } from './components/ThemeToggle';

const NAV = [
  { id: 'create' as Screen, label: 'Record', title: 'Record Scheme', icon: Mic },
  { id: 'schemes' as Screen, label: 'Schemes', title: 'Schemes', icon: List },
  { id: 'po' as Screen, label: 'PO', title: 'Purchase Order', icon: ShoppingCart },
  { id: 'catalog' as Screen, label: 'Catalog', title: 'Catalog', icon: Package },
];

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = checking
  const screen = useStore(s => s.screen);
  const go = useStore(s => s.go);
  const [toast, setToast] = useState<string | null>(null);
  const latency = useStore(s => s.latencyMs);
  const say = (m: string) => { setToast(m); setTimeout(() => setToast(t => (t === m ? null : t)), 2800); };

  useEffect(startSfx, []); // soft sounds that follow the voice state

  useEffect(() => {
    auth.me().then(setUser).catch(() => setUser(null));
    const out = () => { rt.stop(); setUser(null); };
    window.addEventListener('unauthorized', out);
    return () => window.removeEventListener('unauthorized', out);
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshData().catch(e => say(e.message));
    startLive(); // other devices' changes arrive here at once
    return stopLive;
  }, [user]);

  async function signOut() {
    rt.stop();
    useStore.getState().reset();
    await auth.logout().catch(() => {});
    setUser(null);
  }

  if (user === undefined) return <div className="boot muted">Loading…</div>;
  if (!user) return <Login onIn={setUser} />;

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="logo" title="FreeDive AI">F</div>
        {NAV.map(n => (
          <button key={n.id} className={`rail-item ${screen === n.id ? 'on' : ''}`} onClick={() => go(n.id)} aria-current={screen === n.id}>
            <n.icon size={20} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
      <div className="workspace">
        <header className="topbar">
          <h1>{NAV.find(n => n.id === screen)!.title}</h1>
          <div className="topbar-right">
            {latency != null && (
              <span className={`latency ${latency < 700 ? 'fast' : latency < 1200 ? 'ok' : 'slow'}`} title="Speech end → first AI audio">
                ⚡ {latency} ms
              </span>
            )}
            <ThemeToggle />
            <span className="role-badge">{user.role}</span>
            <span className="avatar" title={user.name}>{user.name.slice(0, 1).toUpperCase()}</span>
            <button className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
          </div>
        </header>
        <main className="content">
          <ExpiryBanner />
          {/* Keep Record mounted so a live voice session survives switching tabs */}
          <div hidden={screen !== 'create'}><CreateScheme toast={say} /></div>
          {screen === 'schemes' && <Schemes toast={say} />}
          {screen === 'po' && <PurchaseOrder toast={say} />}
          {screen === 'catalog' && <Catalog toast={say} />}
        </main>
      </div>
      {screen !== 'create' && <VoiceDock />}
      <CameraSheet />
      <ShareSheet />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
