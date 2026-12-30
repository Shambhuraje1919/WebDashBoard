// Copied from the mobile app (freedive-mobile): staff logins on the website use this cheap text voice.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../utils/store';
import { caption } from '../utils/voice/caption';

const STEP = 130; // ms per word
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Big centre caption under the orb: what you said (small), then her reply word by word.
 * She has no voice in the app, so the words light up like subtitles and the ring waves meanwhile.
 */
export function BigCaption() {
  const lines = useStore(s => s.lines);
  // Her reply = the ai lines at the end; your line = the one just before them.
  let k = lines.length;
  while (k > 0 && lines[k - 1].who === 'ai') k--;
  const reply = lines.slice(k).map(l => l.text).join(' ');
  const you = k > 0 && lines[k - 1].who === 'you' ? lines[k - 1] : null;
  const words = reply ? reply.split(/\s+/) : [];

  const [shown, setShown] = useState(words.length);
  const prev = useRef(reply);
  useEffect(() => {
    const old = prev.current; prev.current = reply;
    if (!reply || still()) { setShown(words.length); caption.until = 0; return; }
    // More text added to the same reply: keep the words already shown.
    const from = old && reply.startsWith(old) ? old.split(/\s+/).length : 0;
    setShown(from);
    caption.until = performance.now() + (words.length - from) * STEP + 250;
    let n = from;
    const id = setInterval(() => { n++; setShown(n); if (n >= words.length) clearInterval(id); }, STEP);
    return () => clearInterval(id);
  }, [reply]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!lines.length) return <p className="hint">Try: <i>“Royal Stag quarter, 2 case pe 6 bottle free, 31 tak”</i></p>;
  return (
    <div className="caption" aria-live="polite">
      {you && <p className="cap-you">Aap: “{you.text}”</p>}
      {reply && (
        <p className="cap-ai" aria-label={reply}>
          {words.map((w, i) => <span key={i} className={i < shown ? 'on' : ''}>{w} </span>)}
        </p>
      )}
    </div>
  );
}
