import { useEffect, useRef, useState } from 'react';
import { Orb } from '../components/Orb';
import { Transcript } from '../components/Transcript';
import { DocUpload } from '../components/DocUpload';
import { SchemePreview } from '../components/SchemePreview';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';
import { api, refreshData } from '../utils/api';

export function CreateScheme({ toast }: { toast: (m: string) => void }) {
  const error = useStore(s => s.error);
  const live = useStore(s => s.voice !== 'off' && s.voice !== 'error');
  const card = useRef<HTMLElement>(null);
  // Phone: the orb card sticks to the top; fields typed by voice scroll to just below it.
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--voice-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => { ro.disconnect(); document.documentElement.style.removeProperty('--voice-h'); };
  }, []);
  const [saving, setSaving] = useState(false);

  async function save(status: 'draft' | 'active'): Promise<string> {
    setSaving(true);
    try {
      const st = useStore.getState();
      const s = await api.saveScheme(st.draft, status, st.documents);
      st.reset();
      toast(status === 'active' ? 'Scheme saved and active' : 'Saved as draft');
      refreshData().catch(() => {});
      return s.id;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    rt.onSave = () => save('active');
    rt.prefetch(); // token ready before the first tap
    return () => { rt.onSave = null; };
  }, []);

  return (
    <div className="create">
      <section ref={card} className={`card voice ${live ? 'live' : ''}`}>
        <Orb />
        {error && <p className="err small center">{error}</p>}
        <Transcript />
        <div className="voice-extra"><DocUpload /></div>
      </section>
      <SchemePreview onSave={st => { save(st).catch(e => toast(e.message)); }} saving={saving} />
    </div>
  );
}
