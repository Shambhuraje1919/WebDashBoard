// Register pages turning when the Galla date changes: one page for the next / previous day,
// a quick riffle of many pages for a far date. Later day = the page turns away to the left;
// earlier day = pages come back from the left and land on top.
// Each page bends like paper: it is cut into thin hinged strips, and every strip trails the one
// before it, so the page curls while it lifts and lies flat again when it lands.
import { useEffect, useRef, type ReactNode } from 'react';

export interface FlipSpec { id: number; dir: 1 | -1; dates: string[]; snap: HTMLElement; top: number; left: number; width: number; height: number; total: number }

const STRIPS = 12;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
// Strip i trails by a share of the curl that grows toward the outer edge (the free edge bends most).
const SHARE = Array.from({ length: STRIPS }, (_, i) => (i ? i / ((STRIPS * (STRIPS - 1)) / 2) : 0));

export function PageFlip({ spec, onDone }: { spec: FlipSpec; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current!;
    const leaves = [...box.querySelectorAll<HTMLElement>('.gleaf.turn')];
    const n = leaves.length;
    const each = n === 1 ? 900 : 560;
    const stagger = n === 1 ? 0 : (spec.total - each) / (n - 1);
    const parts = leaves.map(l => ({
      strips: [...l.querySelectorAll<HTMLElement>('.gstrip')],
      shades: [...l.querySelectorAll<HTMLElement>('.gstrip > .gface > .gshade')],
      backs: [...l.querySelectorAll<HTMLElement>('.gstrip > .gback > .gshade')],
    }));
    let dead = false, raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      if (dead) return;
      let running = false;
      parts.forEach((p, li) => {
        const raw = Math.min(1, Math.max(0, (now - t0 - li * stagger) / each));
        if (raw < 1) running = true;
        const e = ease(raw);
        // Spine angle: 0 -> -180 going forward, -180 -> 0 going back. Curl peaks mid-turn.
        const base = spec.dir > 0 ? -180 * e : -180 + 180 * e;
        const curl = 78 * Math.sin(Math.PI * raw) ** 1.15 * (spec.dir > 0 ? 1 : -1);
        const lift = 30 * Math.sin(Math.PI * raw);
        // Light falls from the front: a strip is brighter facing us, darker edge-on. Each strip's shade
        // blends into the next one's, so the bend looks smooth rather than striped.
        let abs = base;
        const dark = p.strips.map((s, i) => {
          const a = i ? curl * SHARE[i] : base;
          if (i) abs += a;
          s.style.transform = i ? `rotateY(${a}deg)` : `translateZ(${lift}px) rotateY(${a}deg)`;
          return 1 - Math.abs(Math.cos((abs * Math.PI) / 180));
        });
        dark.forEach((d, i) => {
          const d2 = dark[i + 1] ?? d;
          p.shades[i].style.background = `linear-gradient(90deg, rgba(60,40,10,${(d * 0.55).toFixed(3)}), rgba(60,40,10,${(d2 * 0.55).toFixed(3)}))`;
          p.backs[i].style.background = `linear-gradient(270deg, rgba(60,40,10,${(d * 0.45 + 0.08).toFixed(3)}), rgba(60,40,10,${(d2 * 0.45 + 0.08).toFixed(3)}))`;
        });
      });
      if (running) raf = requestAnimationFrame(frame);
      else if (spec.dir < 0) box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished.then(() => { if (!dead) onDone(); });
      else onDone();
    };
    raf = requestAnimationFrame(frame);
    return () => { dead = true; cancelAnimationFrame(raf); }; // dev mode runs this twice
  }, []);

  const w = spec.width / STRIPS;
  /** One page as nested hinged strips; `face(i)` is what strip i shows (its slice of the page). */
  const leaf = (key: string, z: number, face: (i: number) => ReactNode) => {
    let inner: ReactNode = null;
    for (let i = STRIPS - 1; i >= 0; i--) {
      inner = (
        <div className="gstrip" style={{ width: w + 1.6, left: i ? w - 0.5 : 0 }}>
          <div className="gface"><div className="gslice" style={{ width: spec.width, left: -i * w }}>{face(i)}</div><div className="gshade" /></div>
          <div className="gback"><div className="gshade" /></div>
          {inner}
        </div>
      );
    }
    return <div key={key} className="gleaf turn" style={{ zIndex: z }}>{inner}</div>;
  };
  const blank = (d: string) => () => (
    <div className="gpaper">
      <div className="gleaf-date ink">{fmt(d)}</div>
      <div className="gleaf-card" />
    </div>
  );
  const snapFace = () => <SnapSlice spec={spec} />;
  return (
    <div ref={ref} className="gflip" style={{ top: spec.top, left: spec.left, width: spec.width, height: spec.height }} aria-hidden="true">
      {spec.dir > 0
        ? <>
            {leaf('snap', 100, snapFace)}
            {spec.dates.slice(0, -1).map((d, i) => leaf(d, 99 - i, blank(d)))}
          </>
        : <>
            <div className="gleaf base"><SnapSlice spec={spec} /></div>
            {spec.dates.map((d, i) => leaf(d, 10 + i, blank(d)))}
          </>}
    </div>
  );
}

/** A copy of the old page, cut to what was on screen. */
function SnapSlice({ spec }: { spec: FlipSpec }) {
  const put = (el: HTMLDivElement | null) => {
    if (!el || el.firstChild) return;
    const c = spec.snap.cloneNode(true) as HTMLElement;
    c.style.transform = `translateY(${-spec.top}px)`;
    c.setAttribute('inert', '');
    el.appendChild(c);
  };
  return <div ref={put} className="gsnap" />;
}
