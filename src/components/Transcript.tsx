import { useEffect, useRef } from 'react';
import { useStore } from '../utils/store';

/** Captions: newest line at the bottom, older lines move up and out of view. */
export function Transcript() {
  const lines = useStore(s => s.lines).slice(-20);
  const box = useRef<HTMLUListElement>(null);
  const last = lines[lines.length - 1];
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [lines.length, last?.text]);
  if (!lines.length) return <p className="hint">Try: <i>“Royal Stag quarter, 2 case pe 6 bottle free, 31 tak”</i></p>;
  return (
    <ul className="transcript" ref={box} aria-live="polite">
      {lines.map((l, i) => (
        <li key={i} className={`${l.who} ${i === lines.length - 1 ? 'is-new' : ''}`}><b>{l.who === 'you' ? 'You' : 'AI'}:</b> {l.text}</li>
      ))}
    </ul>
  );
}
