import { useEffect, useState } from 'react';
import { Orb } from '../components/Orb';
import { Transcript } from '../components/Transcript';
import { DocUpload } from '../components/DocUpload';
import { SchemePreview } from '../components/SchemePreview';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';
import { api, refreshData } from '../utils/api';

export function CreateScheme({ toast }: { toast: (m: string) => void }) {
  const error = useStore(s => s.error);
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
      <section className="card voice">
        <Orb />
        {error && <p className="err small center">{error}</p>}
        <Transcript />
        <DocUpload />
      </section>
      <SchemePreview onSave={st => { save(st).catch(e => toast(e.message)); }} saving={saving} />
    </div>
  );
}
