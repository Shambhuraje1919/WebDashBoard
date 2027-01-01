import { useCallback, useEffect, useState } from 'react';
import { Mic, List, ShoppingCart, Package, Store, BookOpen, Settings as Gear, LogOut, Menu } from 'lucide-react';
import { CreateScheme } from './screens/CreateScheme';
import { Schemes } from './screens/Schemes';
import { PurchaseOrder } from './screens/PurchaseOrder';
import { Catalog } from './screens/Catalog';
import { Shop } from './screens/Shop';
import { Galla } from './screens/Galla';
import { Settings } from './screens/Settings';
import { useT } from './utils/i18n';
import { ORB_COLORS } from './domain/profile';
import { Login } from './screens/Login';
import { Onboarding } from './screens/Onboarding';
import { SpiritHost } from './components/Spirit';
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

// For now the app is only the Galla cash book: no menu, no other pages (set false to bring them back).
const GALLA_ONLY = true;
// Pages kept but not in the menu for now (voice can still open them).
const HIDDEN: Screen[] = ['settings', 'catalog', 'po'];
const NAV = [
  { id: 'create' as Screen, label: 'Record', title: 'Record Scheme', icon: Mic },
  { id: 'schemes' as Screen, label: 'Schemes', title: 'Schemes', icon: List },
  { id: 'po' as Screen, label: 'PO', title: 'Purchase Order', icon: ShoppingCart },
  { id: 'catalog' as Screen, label: 'Catalog', title: 'Catalog', icon: Package },
  { id: 'shop' as Screen, label: 'Dukaan', title: 'Dukaan', icon: Store },
  { id: 'galla' as Screen, label: 'Cash Book', title: 'Cash Book', icon: BookOpen },
  { id: 'settings' as Screen, label: 'Settings', title: 'Settings', icon: Gear },
];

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

  useEffect(() => { useStore.setState({ role: user?.role ?? '' }); rt.forgetToken(); if (user?.role === 'Owner') rt.prefetch(); }, [user]);
  // Staff never land on owner pages (Settings, Record), even from an old saved screen.
  useEffect(() => { if (user?.role === 'Staff' && (screen === 'settings' || screen === 'create' || screen === 'po')) go('shop'); }, [user, screen, go]);

  useEffect(() => { if (GALLA_ONLY && user && screen !== 'galla') go('galla'); }, [user, screen, go]);

  const onboarded = useCallback(() => setUser(u => (u ? { ...u, onboarded: true } : u)), []);

  async function signOut() {
    rt.stop();
    useStore.getState().reset();
    await auth.logout().catch(() => {});
    setUser(null);
  }

  if (user === undefined) return <div className="boot muted">Loading…</div>;
  if (!user) return <Login onIn={setUser} />;
  // One 3D avatar for the whole signed-in app (onboarding too): she moves between the orbs, never reloads.
  const body = user.onboarded === false ? <Onboarding name={user.name} onDone={onboarded} /> : (
    <div className={`shell${GALLA_ONLY ? ' galla-only' : ''}`} data-staff={user.role === 'Staff' ? '' : undefined}>
      {!GALLA_ONLY && <nav className="rail" aria-label="Main">
        <div className="logo" title="FreeDive AI">F</div>
        {NAV.filter(n => !HIDDEN.includes(n.id) && (user.role !== 'Staff' || !['settings', 'create', 'po'].includes(n.id))).map(n => (
          <button key={n.id} data-label={n.label} className={`rail-item ${screen === n.id ? 'on' : ''}`} onClick={() => go(n.id)} aria-current={screen === n.id}>
            <n.icon size={20} />
            <span>{t(n.label)}</span>
          </button>
        ))}
      </nav>}
      <div className="workspace">
        <header className="topbar">
          {GALLA_ONLY ? (
            <div className="gtop-left">
              <div className="glogo" title={profile.shop_name || 'FreeDive AI'}>{profile.photo ? <img src={profile.photo} alt="" /> : (profile.shop_name || 'F').slice(0, 1).toUpperCase()}</div>
              <details className="gmenu">
                <summary aria-label="Menu"><Menu size={22} /></summary>
                <div className="gmenu-pop">
                  <div className="gmenu-who"><b>{profile.shop_name || 'Cash Book'}</b><span>{user.name} · {user.role}</span></div>
                  <div className="gmenu-row"><span>Day / night</span><ThemeToggle /></div>
                  <button className="gmenu-row" onClick={signOut}><span>Sign out</span><LogOut size={16} /></button>
                </div>
              </details>
            </div>
          ) : <h1>{t(NAV.find(n => n.id === screen)!.title)}</h1>}
          <div className="topbar-right" hidden={GALLA_ONLY}>
            {latency != null && (
              <span className={`latency ${latency < 700 ? 'fast' : latency < 1200 ? 'ok' : 'slow'}`} title="Speech end → first AI audio">
                ⚡ {latency} ms
              </span>
            )}
            <ThemeToggle />
            {user.role !== 'Staff' && !GALLA_ONLY && <WhatsAppButton />}
            <span className="role-badge">{user.role}</span>
            <button className="avatar" title={user.role === 'Staff' ? `${user.name} (Staff)` : profile.owner_name || user.name} aria-label="Profile" onClick={() => { if (user.role === 'Staff' || GALLA_ONLY) return; useStore.setState({ settingsTab: 'Profile' }); go('settings'); }}>{user.role === 'Staff' ? user.name.slice(0, 1).toUpperCase() : profile.photo ? <img src={profile.photo} alt="" /> : (profile.owner_name || user.name).slice(0, 1).toUpperCase()}</button>
            {user.role === 'Staff' && <span className="staff-tag">{user.name} · Staff</span>}
            <button className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
          </div>
        </header>
        <main className="content">
          {!GALLA_ONLY && <ExpiryBanner />}
          <UndoToast />
          {/* Keep Record mounted so a live voice session survives switching tabs */}
          <div hidden={screen !== 'create'}><CreateScheme toast={say} /></div>
          {screen === 'schemes' && <Schemes toast={say} />}
          {screen === 'po' && <PurchaseOrder toast={say} />}
          {screen === 'catalog' && <Catalog toast={say} />}
          {screen === 'shop' && <Shop toast={say} />}
          {screen === 'galla' && <Galla toast={say} />}
          {screen === 'settings' && <Settings toast={say} />}
        </main>
      </div>
      <VoiceDock hidden={screen === 'create'} docked={GALLA_ONLY} />
      <CameraSheet />
      <ShareSheet />
      <DocViewer />
      <CallSheet />
      <WhatsAppConnect />
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
  return <>{body}<SpiritHost /></>;
}
