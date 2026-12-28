// Bridge between the camera sheet (owns the <video>) and voice tools ("photo lo").
import { useStore } from './store';

let grab: (() => Promise<File>) | null = null;
export const setGrab = (fn: typeof grab) => { grab = fn; };

/** Opens the camera if needed and waits (up to 6 s) until it is ready. */
export async function cameraReady(): Promise<boolean> {
  if (useStore.getState().camera === 'off') useStore.setState({ camera: 'on' });
  for (let i = 0; i < 60 && !grab; i++) await new Promise(r => setTimeout(r, 100));
  return !!grab;
}
export const takePhoto = () => (grab ? grab() : Promise.reject(new Error('Camera band hai')));
