import { Mic, Square } from 'lucide-react';
import { useStore } from '../utils/store';
import { rt } from '../utils/realtime';

const LABEL: Record<string, string> = {
  connecting: 'Connecting…', idle: 'Boliye…', listening: 'Sun raha hoon', thinking: 'Soch raha hoon', speaking: 'Bol raha hoon',
};

/** Voice on every page: the assistant can move between Record, PO, Schemes and Catalog while you talk. */
export function VoiceDock() {
  const voice = useStore(s => s.voice);
  const last = useStore(s => s.lines[s.lines.length - 1]);
  const on = voice !== 'off' && voice !== 'error';
  return (
    <div className={`voice-dock ${on ? 'on' : ''} v-${voice}`} role="region" aria-label="Voice assistant">
      {on && <span className="vd-text"><b>{LABEL[voice] ?? ''}</b>{last && <span className="small muted">{last.who === 'ai' ? '' : 'You: '}{last.text}</span>}</span>}
      <button className={`vd-btn ${on ? 'stop' : ''}`} onClick={() => (on ? rt.stop() : rt.start())} aria-label={on ? 'Stop voice' : 'Start voice'} title={on ? 'Stop' : 'Talk'}>
        {on ? <Square size={18} /> : <Mic size={20} />}
      </button>
    </div>
  );
}
