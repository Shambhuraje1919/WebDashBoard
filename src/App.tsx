import { useCallback, useEffect, useState } from 'react';
import { Mic, List, ShoppingCart, Package, Store, Settings as Gear, LogOut } from 'lucide-react';
import { CreateScheme } from './screens/CreateScheme';
import { Schemes } from './screens/Schemes';
import { PurchaseOrder } from './screens/PurchaseOrder';
import { Catalog } from './screens/Catalog';
import { Shop } from './screens/Shop';
import { Settings } from './screens/Settings';
import { useT } from './utils/i18n';
import { ORB_COLORS } from './domain/profile';
import { Login } from './screens/Login';
import { Onboarding } from './screens/Onboarding';
import { VoiceDock } from './components/VoiceDock';
import { CameraSheet } from './components/CameraSheet';
import { ShareSheet } from './components/ShareSheet';
import { DocViewer } from './components/DocViewer';
import { CallSheet } from './components/CallSheet';
import { WhatsAppConnect, WhatsAppButton } from './components/WhatsAppConnect';
import { ExpiryBanner } from './components/ExpiryBanner';
import { UndoToast } from './components/UndoToast';
import { useStore, type Screen } from './utils/store';
import { auth, refreshData, refreshShop, refreshProfile, type User } from './utils/api';
import { rt } from './utils/realtime';
import { startLive, stopLive } from './utils/live';
import { startSfx } from './utils/voice/sfx';
import { ThemeToggle } from './components/ThemeToggle';

const NAV = [
  { id: 'create' as Screen, label: 'Record', title: 'Record Scheme', icon: Mic },
  { id: 'schemes' as Screen, label: 'Schemes', title: 'Schemes', icon: List },
  { id: 'po' as Screen, label: 'PO', title: 'Purchase Order', icon: ShoppingCart },
  { id: 'catalog' as Screen, label: 'Catalog', title: 'Catalog', icon: Package },
  { id: 'shop' as Screen, label: 'Dukaan', title: 'Dukaan', icon: Store },
  { id: 'settings' as Screen, label: 'Settings', title: 'Settings', icon: Gear },
];

const MOBILE_URL = 'https://freedive-mobile.vercel.app';

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = checking
  const screen = useStore(s => s.screen);
  const go = useStore(s => s.go);
  const [toast, setToast] = useState<string | null>(null);
  const latency = useStore(s => s.latencyMs);
  const profile = useStore(s => s.profile);
  const t = useT();
  // Orb look from Settings: colour (hue turn), size, ring on/off, for every orb on every page.
  useEffect(() => {
    const d = document.documentElement;
    d.style.setProperty('--orb-hue', `${ORB_COLORS.find(c => c.id === profile.orb.color)?.hue ?? 0}deg`);
    d.dataset.orbSize = profile.orb.size;
    d.dataset.orbRing = profile.orb.ring ? 'on' : 'off';
    d.lang = profile.lang === 'hinglish' ? 'en-IN' : profile.lang === 'hindi' ? 'hi' : 'mr';
  }, [profile]);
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
    refreshShop().catch(() => {});
    refreshProfile().catch(() => {});
    startLive(); // other devices' changes arrive here at once
    return stopLive;
  }, [user]);

  useEffect(() => { useStore.setState({ role: user?.role ?? 'Owner' }); }, [user]);

  const onboarded = useCallback(() => setUser(u => (u ? { ...u, onboarded: true } : u)), []);

  async function signOut() {
    rt.stop();
    useStore.getState().reset();
    await auth.logout().catch(() => {});
    setUser(null);
  }

  if (user === undefined) return <div className="boot muted">Loading…</div>;
  if (!user) return <Login onIn={setUser} />;
  if (user.role === 'Staff') return (
    <div className="staff-only"><div className="card">
      <h2>{t('Namaste')} {user.name}</h2>
      <p className="muted">{t('Aap staff hain. Bikri, stock aur udhaar ke liye mobile app use kijiye.')}</p>
      <a className="btn primary" href={MOBILE_URL}>{t('Mobile app kholo')}</a>
      <button className="btn ghost" onClick={signOut}>Sign out</button>
    </div></div>
  );
  if (user.onboarded === false) return <Onboarding name={user.name} onDone={onboarded} />;

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="logo" title="FreeDive AI">F</div>
        {NAV.map(n => (
          <button key={n.id} data-label={n.label} className={`rail-item ${screen === n.id ? 'on' : ''}`} onClick={() => go(n.id)} aria-current={screen === n.id}>
            <n.icon size={20} />
            <span>{t(n.label)}</span>
          </button>
        ))}
      </nav>
      <div className="workspace">
        <header className="topbar">
          <h1>{t(NAV.find(n => n.id === screen)!.title)}</h1>
          <div className="topbar-right">
            {latency != null && (
              <span className={`latency ${latency < 700 ? 'fast' : latency < 1200 ? 'ok' : 'slow'}`} title="Speech end → first AI audio">
                ⚡ {latency} ms
              </span>
            )}
            <ThemeToggle />
            <WhatsAppButton />
            <span className="role-badge">{user.role}</span>
            <button className="avatar" title={profile.owner_name || user.name} aria-label="Profile" onClick={() => { useStore.setState({ settingsTab: 'Profile' }); go('settings'); }}>{profile.photo ? <img src={profile.photo} alt="" /> : (profile.owner_name || user.name).slice(0, 1).toUpperCase()}</button>
            <button className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
          </div>
        </header>
        <main className="content">
          <ExpiryBanner />
          <UndoToast />
          {/* Keep Record mounted so a live voice session survives switching tabs */}
          <div hidden={screen !== 'create'}><CreateScheme toast={say} /></div>
          {screen === 'schemes' && <Schemes toast={say} />}
          {screen === 'po' && <PurchaseOrder toast={say} />}
          {screen === 'catalog' && <Catalog toast={say} />}
          {screen === 'shop' && <Shop toast={say} />}
          {screen === 'settings' && <Settings toast={say} />}
        </main>
      </div>
      {screen !== 'create' && <VoiceDock />}
      <CameraSheet />
      <ShareSheet />
      <DocViewer />
      <CallSheet />
      <WhatsAppConnect />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
