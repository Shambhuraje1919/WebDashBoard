import { useState } from 'react';
import { AlarmClock, X } from 'lucide-react';
import { useStore } from '../utils/store';
import { expiring, whenWord } from '../utils/alerts';

/** "2 scheme jaldi khatam" strip on every page; hidden for the day once closed. */
export function ExpiryBanner() {
  const schemes = useStore(s => s.schemes);
  const today = new Date().toISOString().slice(0, 10);
  const [hidden, setHidden] = useState(() => localStorage.getItem('expiry-hide') === today);
  const soon = expiring(7, schemes);
  if (hidden || !soon.length) return null;
  const open = () => { useStore.setState({ schemeQuery: soon.length === 1 ? soon[0].name : '' }); useStore.getState().go('schemes'); };
  return (
    <div className="expiry" role="status">
      <AlarmClock size={18} />
      <button className="expiry-text" onClick={open}>
        <b>{soon.length === 1 ? 'Scheme jaldi khatam:' : `${soon.length} scheme jaldi khatam:`}</b>{' '}
        {soon.slice(0, 3).map(s => `${s.name} (${whenWord(s.end_date)})`).join(' · ')}{soon.length > 3 ? ` · +${soon.length - 3}` : ''}
      </button>
      <button className="icon-btn" aria-label="Hide for today" onClick={() => { localStorage.setItem('expiry-hide', today); setHidden(true); }}><X size={16} /></button>
    </div>
  );
}
