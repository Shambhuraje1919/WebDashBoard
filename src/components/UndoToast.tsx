import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { undoLast } from '../utils/voice/undo';

/** After any delete (voice or tap): "<what> · Wapas karo" for 10 s. One tap puts it back. */
export function UndoToast() {
  const [msg, setMsg] = useState<{ text: string; canUndo: boolean } | null>(null);
  const timer = useRef<number>();
  const show = (text: string, canUndo: boolean, ms: number) => {
    setMsg({ text, canUndo });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMsg(null), ms);
  };
  useEffect(() => {
    const on = (e: Event) => show(String((e as CustomEvent).detail), true, 10_000);
    window.addEventListener('undotoast', on);
    return () => { window.removeEventListener('undotoast', on); clearTimeout(timer.current); };
  }, []);
  if (!msg) return null;
  return (
    <div className="undo-toast" role="status">
      <span>{msg.text}</span>
      {msg.canUndo && (
        <button className="undo-btn" onClick={async () => { const r = await undoLast(); show(r.say, false, 2500); }}>
          <RotateCcw size={18} /> Wapas karo
        </button>
      )}
    </div>
  );
}
