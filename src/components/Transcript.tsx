import { useStore } from '../utils/store';

export function Transcript() {
  const lines = useStore(s => s.lines).slice(-4);
  if (!lines.length) return <p className="hint">Try: <i>“Royal Stag quarter, 2 case pe 6 bottle free, 31 tak”</i></p>;
  return (
    <ul className="transcript">
      {lines.map((l, i) => (
        <li key={i} className={l.who}><b>{l.who === 'you' ? 'You' : 'AI'}:</b> {l.text}</li>
      ))}
    </ul>
  );
}
