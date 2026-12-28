import { useEffect, useRef, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { useStore } from '../utils/store';
import { setGrab } from '../utils/camera';
import { readSchemeFile, describeFields } from '../utils/schemeDoc';
import { sfx } from '../utils/voice/sfx';
import { rt } from '../utils/realtime';

/** Full-screen back camera. "Photo lo" (voice) or the big button takes the picture; the scheme is read from it. */
export function CameraSheet() {
  const mode = useStore(s => s.camera);
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  const [shot, setShot] = useState(false);

  useEffect(() => {
    if (mode === 'off') return;
    let stream: MediaStream | null = null, gone = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        if (gone) { stream.getTracks().forEach(t => t.stop()); return; }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setGrab(async () => {
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d')!.drawImage(v, 0, 0);
          sfx.shutter(); setShot(true); setTimeout(() => setShot(false), 220);
          const blob = await new Promise<Blob>((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error('Photo nahi bani'))), 'image/jpeg', 0.88));
          return new File([blob], `scheme-photo-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.jpg`, { type: 'image/jpeg' });
        });
      } catch (e) {
        setErr((e as Error).name === 'NotAllowedError' ? 'Camera ki permission dijiye (browser settings).' : 'Camera nahi khula.');
      }
    })();
    return () => { gone = true; setGrab(null); stream?.getTracks().forEach(t => t.stop()); };
  }, [mode === 'off']);

  if (mode === 'off') return null;
  const close = () => { useStore.setState({ camera: 'off' }); setErr(''); };

  // Tap on the button (no voice): take, read, fill the form, tell the voice if a call is on.
  const tap = async () => {
    const { takePhoto } = await import('../utils/camera');
    try {
      const f = await takePhoto();
      useStore.setState({ camera: 'reading' });
      const fields = await readSchemeFile(f);
      useStore.setState({ camera: 'off', screen: 'create' });
      if (rt.connected) rt.note(`Photo se ye scheme details mili aur form me bhar di: ${JSON.stringify(fields)}. Bolo: "Photo se bhar diya: ${describeFields(fields)}." phir sirf missing cheezein poochho.`);
    } catch (e) {
      useStore.setState({ camera: 'on' });
      setErr(`Padh nahi paya: ${(e as Error).message}. Dobara koshish kijiye.`);
    }
  };

  return (
    <div className="cam-sheet" role="dialog" aria-label="Camera">
      <video ref={video} playsInline muted className="cam-video" />
      <div className="cam-frame" aria-hidden />
      {shot && <div className="cam-flash" aria-hidden />}
      <button className="cam-close" onClick={close} aria-label="Close camera"><X size={24} /></button>
      <div className="cam-hint">{err || (mode === 'reading' ? '' : 'Scheme letter frame mein rakhiye, phir "photo lo" boliye')}</div>
      {mode === 'reading' && <div className="cam-reading"><Loader2 size={34} className="spin" /> Padh raha hoon…</div>}
      <button className="cam-shoot" onClick={tap} disabled={mode === 'reading'} aria-label="Take photo"><span /></button>
    </div>
  );
}
