import { useRef, useState } from 'react';
import { Paperclip, Check, AlertCircle, Loader2, Camera } from 'lucide-react';
import { readSchemeFile, describeFields } from '../utils/schemeDoc';
import { DocThumbs } from './DocViewer';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';

interface Item { name: string; state: 'busy' | 'ok' | 'err'; msg?: string }

export function DocUpload() {
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [drag, setDrag] = useState(false);
  const docs = useStore(s => s.documents);

  async function handle(files: FileList | null) {
    for (const f of Array.from(files || [])) {
      setItems(s => [...s, { name: f.name, state: 'busy' }]);
      const upd = (p: Partial<Item>) => setItems(s => s.map(i => (i.name === f.name ? { ...i, ...p } : i)));
      try {
        const fields = await readSchemeFile(f);
        upd({ state: 'ok', msg: describeFields(fields) || undefined });
        if (rt.connected) rt.note(`Document "${f.name}" se ye scheme details mili aur form me bhar di: ${JSON.stringify(fields)}. Sirf missing cheezein poochho.`);
      } catch (e) {
        upd({ state: 'err', msg: (e as Error).message });
      }
    }
  }

  return (
    <div className="doc-actions">
      <button className="drop cam" onClick={() => useStore.setState({ camera: 'on' })}>
        <Camera size={18} /> Photo khicho <span className="muted small">scheme letter</span>
      </button>
      <button
        className={`drop ${drag ? 'is-drag' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={e => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); handle(e.dataTransfer.files); }}
      >
        <Paperclip size={16} /> Upload scheme docs <span className="muted small">PDF, photo, DOCX</span>
      </button>
      <input ref={input} type="file" hidden multiple accept=".pdf,.docx,.txt,image/*" onChange={e => { handle(e.target.files); e.target.value = ''; }} />
      <DocThumbs docs={docs} />
      {!!items.length && (
        <ul className="docs">
          {items.map(i => (
            <li key={i.name}>
              {i.state === 'busy' && <Loader2 size={14} className="spin" />}
              {i.state === 'ok' && <Check size={14} className="ok" />}
              {i.state === 'err' && <AlertCircle size={14} className="err" />}
              <span>{i.name}</span>
              {i.msg && <span className={`${i.state === 'err' ? 'err' : 'muted'} small`}> — {i.msg}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
