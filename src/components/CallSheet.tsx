import { X, Phone, MessageCircle } from 'lucide-react';
import { useStore } from '../utils/store';

/** Call or chat a supplier. Phones only dial after a tap (browser rule), so this is one big button. */
export function CallSheet() {
  const c = useStore(s => s.call);
  if (!c?.phone) return null;
  const close = () => useStore.setState({ call: null });
  const num = c.phone.replace(/^(\d{2})(\d{5})(\d{5})$/, '+$1 $2 $3');
  return (
    <div className="sheet-back" onClick={close}>
      <div className="share-sheet card" role="dialog" aria-label={`Call ${c.name}`} onClick={e => e.stopPropagation()}>
        <div className="card-head"><h2>{c.name}</h2><button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button></div>
        <p className="call-num">{num}</p>
        <a className="btn wa-btn call-btn" href={`tel:+${c.phone}`} onClick={close}><Phone size={20} /> Call karo</a>
        <a className="btn ghost" href={`https://wa.me/${c.phone}`} target="_blank" rel="noopener" onClick={close}><MessageCircle size={16} /> WhatsApp chat</a>
      </div>
    </div>
  );
}
