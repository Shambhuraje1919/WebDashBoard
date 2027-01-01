// Her voice in two taps: Aurat / Aadmi, and how robotic she sounds (Normal / Light / Medium / Strong).
// Both apply while she is talking: the robot level at once, a new voice after her current sentence (same conversation).
import { useStore } from '../utils/store';
import { api } from '../utils/api';
import { DEFAULT_VOICE, isMaleVoice, type Profile } from '../domain/profile';
import { ROBOT_LEVELS } from '../utils/voice/robot';

export function VoiceStyle({ labels = true }: { labels?: boolean }) {
  const pr = useStore(s => s.profile);
  const male = isMaleVoice(pr.voice), robot = pr.robot ?? 0;
  const save = async (p: Partial<Profile>) => {
    const before = useStore.getState().profile;
    useStore.setState({ profile: { ...before, ...p } }); // heard at once, saved behind
    try { useStore.setState({ profile: await api.profile.set(p) }); }
    catch { useStore.setState({ profile: before }); return; }
    if (p.voice && p.voice !== before.voice) { const { rt } = await import('../utils/realtime'); void rt.switchVoice(); }
  };
  return (
    <div className="vstyle">
      {labels && <span className="vs-l">Awaaz</span>}
      <div className="seg" role="group" aria-label="Awaaz">
        <button type="button" className={male ? '' : 'on'} aria-pressed={!male} onClick={() => male && save({ voice: DEFAULT_VOICE.female })}>Aurat</button>
        <button type="button" className={male ? 'on' : ''} aria-pressed={male} onClick={() => !male && save({ voice: DEFAULT_VOICE.male })}>Aadmi</button>
      </div>
      {labels && <span className="vs-l">Robot awaaz</span>}
      <div className="seg" role="group" aria-label="Robot awaaz">
        {ROBOT_LEVELS.map(l => (
          <button type="button" key={l.id} className={robot === l.id ? 'on' : ''} aria-pressed={robot === l.id} onClick={() => robot !== l.id && save({ robot: l.id })}>{l.label}</button>
        ))}
      </div>
    </div>
  );
}
