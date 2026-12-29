import { useEffect, useState } from 'react';
import { X, FileDown, MessageCircle } from 'lucide-react';
import { useStore } from '../utils/store';
import { poPdfFile, downloadPOPdf } from '../utils/poPdf';
import { api } from '../utils/api';

const WA = (phone: string | undefined, text: string) => `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`;

/** Sends a saved PO on WhatsApp. Browsers only share after a tap, so voice opens this and the owner taps once. */
export function ShareSheet() {
  const req = useStore(s => s.share);
  const [file, setFile] = useState<File | null>(null);
  const [linked, setLinked] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { setMsg(''); if (req) api.wa.status().then(s => setLinked(s.state === 'open')).catch(() => setLinked(false)); }, [req]);
  useEffect(() => { setFile(null); if (req) poPdfFile(req.po, req.names).then(setFile).catch(() => {}); }, [req]);
  if (!req) return null;
  const close = () => useStore.setState({ share: null });
  const canFile = !!file && !!navigator.canShare?.({ files: [file] });

  const send = async () => {
    // Linked WhatsApp + saved number: send straight from the server, no app switch.
    if (linked && req.phone && file) {
      setMsg('Bhej raha hoon…');
      try { await api.wa.sendPO(req.po.supplier_id, file, req.text); setMsg(''); close(); return; }
      catch (e) { setMsg(`Seedha nahi gaya (${(e as Error).message}). WhatsApp app se bhejiye.`); setLinked(false); return; }
    }
    if (canFile) {
      try { await navigator.share({ files: [file!], text: req.text }); close(); return; }
      catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    // Desktop / no file sharing: open the chat with the order text, and save the PDF to attach.
    if (file) await downloadPOPdf(req.po, req.names).catch(() => {});
    window.open(WA(req.phone, req.text), '_blank', 'noopener');
    close();
  };

  return (
    <div className="sheet-back" onClick={close}>
      <div className="share-sheet card" role="dialog" aria-label="Send PO on WhatsApp" onClick={e => e.stopPropagation()}>
        <div className="card-head"><h2>PO {req.po.no} · {req.names.supplier}</h2><button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button></div>
        <pre className="share-text">{req.text}</pre>
        <button className="btn wa-btn" onClick={send} autoFocus>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.5-.5-1-1.1-1.3-1.7-.1-.2 0-.4.1-.5l.4-.4.2-.4v-.4l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.6.6-.9 1.4-.9 2.2.1 1 .5 2 1.1 2.8 1.2 1.7 2.7 3 4.6 3.8.5.2 1 .4 1.5.5.6.2 1.2.1 1.7-.1.5-.3 1-.7 1.1-1.3.1-.3.1-.6 0-.8l-.4-.2Z"/></svg>
          {linked && req.phone ? `Seedha bhejo: ${req.names.supplier}` : 'WhatsApp pe bhejo'}
        </button>
        <div className="share-row">
          {req.phone && canFile && <a className="btn ghost small" href={WA(req.phone, req.text)} target="_blank" rel="noopener" onClick={close}><MessageCircle size={15} /> Sirf message</a>}
          <button className="btn ghost small" onClick={() => downloadPOPdf(req.po, req.names)}><FileDown size={15} /> PDF</button>
        </div>
        {msg && <p className="small">{msg}</p>}
        <p className="muted small">{linked && req.phone ? 'Aapke WhatsApp se seedha supplier ko jayega.' : canFile ? 'WhatsApp chuniye, phir supplier ka chat.' : req.phone ? `Chat khulega: +${req.phone}. PDF download ho jayegi, use attach kijiye.` : 'Supplier ka number Catalog > Suppliers mein daaliye, seedha unka chat khulega.'}</p>
      </div>
    </div>
  );
}
