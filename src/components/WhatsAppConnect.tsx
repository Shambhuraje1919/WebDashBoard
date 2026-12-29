import { useEffect, useState } from 'react';
import { X, Loader2, CheckCircle2 } from 'lucide-react';
import { api, type WAStatus } from '../utils/api';
import { useStore } from '../utils/store';

/** Link the owner's WhatsApp once (QR scan). After that, POs go to suppliers automatically by voice. */
export function WhatsAppConnect() {
  const open = useStore(s => s.waOpen);
  const [st, setSt] = useState<WAStatus | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const tick = () => api.wa.status().then(s => alive && setSt(s)).catch(() => {});
    // Opening the window starts the QR by itself: the owner only scans.
    api.wa.status().then(s => (s.state === 'off' ? api.wa.connect() : s)).then(s => alive && setSt(s)).catch(e => setErr(e.message));
    const t = setInterval(tick, 2000);
    return () => { alive = false; clearInterval(t); };
  }, [open]);
  if (!open) return null;
  const close = () => { useStore.setState({ waOpen: false }); setErr(''); };
  const connect = () => { setErr(''); setSt(s => ({ ...(s ?? { qr: null, me: null }), state: 'connecting' })); api.wa.connect().then(setSt).catch(e => setErr(e.message)); };
  const logout = () => { if (confirm('WhatsApp disconnect karein?')) api.wa.logout().then(setSt); };

  return (
    <div className="sheet-back" onClick={close}>
      <div className="share-sheet card wa-connect" role="dialog" aria-label="Connect WhatsApp" onClick={e => e.stopPropagation()}>
        <div className="card-head"><h2>WhatsApp connect</h2><button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button></div>
        {!st && <p className="muted"><Loader2 size={16} className="spin" /> Dekh raha hoon…</p>}
        {st?.state === 'open' && <>
          <p className="wa-ok"><CheckCircle2 size={22} /> Connected{st.me ? `: +${st.me}` : ''}</p>
          <p className="muted small">Ab boliye "PO 10 Kulkarni ko bhejo". PO seedha supplier ke WhatsApp pe jayega.</p>
          <button className="btn ghost small" onClick={logout}>Disconnect</button>
        </>}
        {st?.state === 'qr' && st.qr && <>
          <img className="wa-qr" src={st.qr} alt="WhatsApp QR code" />
          <ol className="wa-steps small">
            <li>Phone pe WhatsApp kholiye</li>
            <li>⋮ Menu → <b>Linked devices</b> → <b>Link a device</b></li>
            <li>Is QR ko scan kijiye</li>
          </ol>
        </>}
        {st?.state === 'connecting' && <p className="muted"><Loader2 size={16} className="spin" /> Connect ho raha hai…</p>}
        {st?.state === 'off' && <>
          <p className="small">Apna WhatsApp ek baar jodiye. Phir PO bolte hi supplier ko PDF chali jayegi, bina tap ke.</p>
          <button className="btn wa-btn" onClick={connect}>QR dikhao</button>
          <p className="muted small">Sirf saved supplier numbers pe, ek-ek karke. Bulk message nahi.</p>
        </>}
        {err && <p className="err small">{err}</p>}
      </div>
    </div>
  );
}

/** Top-bar WhatsApp icon: green dot when linked. */
export function WhatsAppButton() {
  const [on, setOn] = useState(false);
  const open = useStore(s => s.waOpen);
  useEffect(() => { api.wa.status().then(s => setOn(s.state === 'open')).catch(() => {}); }, [open]);
  return (
    <button className={`icon-btn wa-top ${on ? 'on' : ''}`} onClick={() => useStore.setState({ waOpen: true })} aria-label="WhatsApp connect" title={on ? 'WhatsApp connected' : 'Connect WhatsApp'}>
      <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Z"/></svg>
    </button>
  );
}
