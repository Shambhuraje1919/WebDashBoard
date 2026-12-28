import { useId, useMemo, useRef, useState, type InputHTMLAttributes } from 'react';

export interface Option { label: string; value?: string; hint?: string }

/** Rank: whole label starts with query > every word of the query starts a word > contains. */
export function rank(query: string, options: Option[], limit = 6): Option[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const qWords = q.split(/\s+/);
  const scored: { o: Option; s: number }[] = [];
  for (const o of options) {
    const l = o.label.toLowerCase();
    if (l === q) { scored.push({ o, s: 0 }); continue; }
    if (l.startsWith(q)) { scored.push({ o, s: 1 }); continue; }
    const words = l.split(/[\s·,/()-]+/).filter(Boolean);
    if (qWords.every(w => words.some(x => x.startsWith(w)))) { scored.push({ o, s: 2 }); continue; }
    if (l.includes(q)) scored.push({ o, s: 3 });
  }
  return scored.sort((a, b) => a.s - b.s || a.o.label.length - b.o.label.length).slice(0, limit).map(x => x.o);
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (text: string) => void;
  options: Option[];
  /** Called when a suggestion is accepted (Tab / Enter / → / tap). */
  onPick?: (o: Option) => void;
  /** Comma-separated list: completes the part after the last comma. */
  multi?: boolean;
  inputClassName?: string;
};

/**
 * Text input with inline ghost completion (Tab to accept) and a tap-friendly suggestion list.
 * Keeps typing minimal on desktop and phone alike.
 */
export function AutoInput({ value, onChange, options, onPick, multi, className, inputClassName, onKeyDown, onBlur, onFocus, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const listId = useId();

  const cut = multi ? value.lastIndexOf(',') + 1 : 0;
  const head = value.slice(0, cut);
  const token = value.slice(cut).replace(/^\s+/, '');
  const lead = value.slice(cut, value.length - token.length); // spaces after the comma

  const taken = useMemo(() => new Set(multi ? head.split(',').map(s => s.trim().toLowerCase()) : []), [head, multi]);
  const matches = useMemo(() => rank(token, options.filter(o => !taken.has(o.label.toLowerCase()))), [token, options, taken]);
  const exact = matches.length === 1 && matches[0].label === token; // same case too: "sharma wine shop" still gets fixed to "Sharma Wine Shop"
  const best = matches[Math.min(active, matches.length - 1)];
  // Ghost only when the suggestion literally continues what was typed.
  const ghost = open && best && token && best.label.toLowerCase().startsWith(token.toLowerCase()) ? best.label.slice(token.length) : '';

  function accept(o: Option) {
    const next = multi ? `${head}${head ? ' ' : ''}${o.label}, ` : o.label;
    onChange(multi ? next.replace(/^\s+/, '') : next);
    onPick?.(o);
    setOpen(!!multi);
    setActive(0);
    requestAnimationFrame(() => ref.current?.focus());
  }

  return (
    <div className={`auto ${className ?? ''}`}>
      <input
        {...rest}
        ref={ref}
        className={inputClassName}
        value={value}
        autoComplete="off"
        role="combobox"
        aria-expanded={open && matches.length > 0 && !(exact && !multi)}
        aria-controls={listId}
        aria-autocomplete="both"
        onChange={e => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={e => { setOpen(true); onFocus?.(e); }}
        onBlur={e => { setTimeout(() => setOpen(false), 120); onBlur?.(e); }}
        onKeyDown={e => {
          const list = open && matches.length > 0;
          if (list && (e.key === 'Tab' && !e.shiftKey || e.key === 'Enter' || (e.key === 'ArrowRight' && ghost && ref.current?.selectionStart === value.length))) {
            if (!exact || e.key !== 'Tab' || multi) { e.preventDefault(); accept(best); return; }
          }
          if (list && e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (a + 1) % matches.length); return; }
          if (list && e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (a - 1 + matches.length) % matches.length); return; }
          if (e.key === 'Escape') setOpen(false);
          onKeyDown?.(e);
        }}
      />
      {ghost && (
        <div className={`auto-ghost ${inputClassName ?? ''}`} aria-hidden>
          <span className="typed">{head}{lead}{token}</span><span className="rest">{ghost}</span><kbd>Tab</kbd>
        </div>
      )}
      {open && matches.length > 0 && !(exact && !multi) && (
        <ul className="auto-list" id={listId} role="listbox">
          {matches.map((o, i) => (
            <li key={(o.value ?? '') + o.label} role="option" aria-selected={i === active}
              className={i === active ? 'on' : ''}
              onMouseDown={e => { e.preventDefault(); accept(o); }}
              onMouseEnter={() => setActive(i)}>
              <span>{o.label}</span>{o.hint && <span className="hint-txt">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
