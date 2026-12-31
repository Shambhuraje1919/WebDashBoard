import { useEffect, useState } from 'react';
import { FreqRing } from './FreqRing';
import { useSpiritSlot } from './Spirit';
import { Hand, PhoneOff, Volume2, VolumeX } from 'lucide-react';
import { rt } from '../utils/realtime';
import { useStore, type VoiceState } from '../utils/store';
import { sfxOn, setSfx } from '../utils/voice/sfx';

const LABEL: Record<VoiceState, string> = {
  off: 'Tap to talk', connecting: 'Connecting…', idle: 'Boliye, sun rahi hoon', listening: 'Sun rahi hoon…',
  thinking: 'Samajh raha hoon…', speaking: 'Bol raha hoon…', error: 'Tap to retry',
};

/**
 * The same glob as the floating mic, big and without the icon:
 * a swirling colour core with a frequency ring that follows whoever is talking.
 */
export function Orb() {
  const voice = useStore(s => s.voice);
  const activity = useStore(s => s.activity);
  const [sound, setSound] = useState(sfxOn());
  const spirit = useSpiritSlot(); // the 3D avatar sits inside the ring
  useEffect(() => { const f = () => setSound(sfxOn()); window.addEventListener('sfxchange', f); return () => window.removeEventListener('sfxchange', f); }, []);

  // Tap while she talks = stop her (call stays on). Otherwise tap starts / ends the call.
  const toggle = () => (voice === 'speaking' ? rt.interrupt() : rt.connected ? rt.stop() : rt.start());
  const live = voice !== 'off' && voice !== 'error';
  const label = live && activity ? activity : LABEL[voice];

  return (
    <div className="orb-wrap">
      <button className="orb-btn" onClick={toggle} aria-label={voice === 'speaking' ? 'Stop talking' : rt.connected ? 'End voice' : 'Start voice'} aria-pressed={rt.connected}>
        <div ref={spirit.ref} data-spirit-inset="0.17" className={`orb glob v-${voice} ${live && activity ? 'working' : ''} ${live ? 'live' : ''}${spirit.ready ? ' spirit-on' : ''}`}>
          <FreqRing bars={48} className="glob-ring" />
          <span className="glob-core"><span className="vd-glob" /><span className="vd-glob g2" /></span>
        </div>
      </button>
      <div className="orb-row">
        <div className={`orb-label is-${live && activity ? 'working' : voice}`} aria-live="polite">{label}</div>
        <button className="icon-btn orb-sound" aria-label={sound ? 'Sound effects off' : 'Sound effects on'} title={sound ? 'Sound effects on' : 'Sound effects off'}
          onClick={() => { setSfx(!sound); setSound(!sound); }}>{sound ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
      </div>
      {live && (
        <div className="orb-actions">
          {voice === 'speaking' && <button className="btn small" onClick={() => rt.interrupt()}><Hand size={15} /> Ruko</button>}
          <button className="btn small ghost" onClick={() => rt.stop()}><PhoneOff size={15} /> End</button>
        </div>
      )}
    </div>
  );
}
