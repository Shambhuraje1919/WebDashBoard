import { X, ExternalLink } from 'lucide-react';
import { useStore } from '../utils/store';
import type { SchemeDoc } from '../domain/types';

export const docUrl = (d: SchemeDoc) => `/api/docs/${encodeURIComponent(d.path)}`;
export const isImage = (d: SchemeDoc) => d.kind === 'image' || /\.(jpe?g|png|webp)$/i.test(d.path) || /\.(jpe?g|png|webp|heic)$/i.test(d.name);

/** Full-screen view of a scheme letter (photo or PDF). */
export function DocViewer() {
  const d = useStore(s => s.viewDoc);
  if (!d) return null;
  const close = () => useStore.setState({ viewDoc: null });
  return (
    <div className="sheet-back doc-back" onClick={close}>
      <div className="doc-view" role="dialog" aria-label={d.name} onClick={e => e.stopPropagation()}>
        <div className="doc-bar">
          <b className="doc-name">{d.name}</b>
          <a className="icon-btn" href={docUrl(d)} target="_blank" rel="noopener" aria-label="Open in new tab"><ExternalLink size={17} /></a>
          <button className="icon-btn" onClick={close} aria-label="Close"><X size={18} /></button>
        </div>
        {isImage(d) ? <img src={docUrl(d)} alt={d.name} /> : d.kind === 'pdf' || /\.pdf$/i.test(d.name) ? <iframe src={docUrl(d)} title={d.name} /> : <p className="muted">Is file ko <a href={docUrl(d)} target="_blank" rel="noopener">yahan kholiye</a>.</p>}
      </div>
    </div>
  );
}

/** Small preview tiles of the letters attached to the scheme being recorded. */
export function DocThumbs({ docs }: { docs: SchemeDoc[] }) {
  if (!docs.length) return null;
  return (
    <div className="doc-thumbs">
      {docs.map(d => (
        <button key={d.path} className="doc-thumb" onClick={() => useStore.setState({ viewDoc: d })} title={d.name}>
          {isImage(d) ? <img src={docUrl(d)} alt="" /> : <span className="doc-pdf">PDF</span>}
          {d.cropped && <span className="doc-tag">Cropped</span>}
        </button>
      ))}
    </div>
  );
}
