import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

// Night / day. First visit follows the phone's setting; after a tap the choice is remembered.
// index.html sets data-theme before first paint, so there is no white flash at night.
type Theme = 'light' | 'dark';
const current = (): Theme => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'dark' ? '#0B1024' : '#FFFFFF');
}

/** Set the theme from anywhere (voice); every toggle button follows. */
export function setTheme(t: Theme) {
  localStorage.setItem('theme', t);
  apply(t);
  window.dispatchEvent(new CustomEvent('themechange', { detail: t }));
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(current);
  useEffect(() => {
    // Follow the phone's setting live, until the owner picks one.
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => { if (!localStorage.getItem('theme')) { const t = mq.matches ? 'dark' : 'light'; apply(t); setTheme(t); } };
    mq.addEventListener('change', onChange);
    const sync = () => setTheme(current());
    window.addEventListener('themechange', sync);
    return () => { mq.removeEventListener('change', onChange); window.removeEventListener('themechange', sync); };
  }, []);
  const flip = () => {
    const t: Theme = theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', t);
    apply(t);
    setTheme(t);
  };
  const night = theme === 'dark';
  return (
    <button className={`icon-btn theme-btn ${className}`} onClick={flip} aria-label={night ? 'Day mode' : 'Night mode'} title={night ? 'Day mode' : 'Night mode'}>
      {night ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  );
}
