import { Fragment, useEffect, useRef } from 'react';
import { CREDITS } from '@/data/credits';
import { BODIES } from '@/data/bodies';
import { readable } from './BodyPanel';
import { DISCLOSURES } from './disclosures';
import { Close } from './icons';
import { useUi } from './uiStore';

const KEYS: [string, string][] = [
  ['/', 'Find a place'], ['Space', 'Play or pause time'], [',', 'Slower'], ['.', 'Faster'],
  ['O', 'Orbits'], ['L', 'Names'], ['0', 'Overview'], ['H', 'Hide or show the interface'],
  ['Arrows', 'Look around'], ['+ or \u2212', 'Closer or farther'],
];
const SOURCES = [...new Set(BODIES.map((b) => readable(b.source)))];

/** Credits name files; show what the file is a picture of. */
const title = (asset: string) => {
  if (/stars/.test(asset)) return 'Star catalogue';
  if (/moonTerms/.test(asset)) return 'Motion of the Moon';
  if (/\.gen\.ts/.test(asset)) return 'Positions of planets and moons';
  const t = asset.replace(/^.*\//, '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** One entry per source and licence, listing everything it covers. */
const GROUPED = [...CREDITS.reduce((m, c) => {
  const k = `${c.source}|${c.license}`;
  return m.set(k, [...(m.get(k) ?? []), c]);
}, new Map<string, typeof CREDITS>()).values()];

export function About() {
  const ref = useRef<HTMLDialogElement>(null);
  const open = useUi((s) => s.about);
  const close = () => useUi.getState().set({ about: false });
  useEffect(() => {
    if (open && !ref.current!.open) ref.current!.showModal();
    if (!open && ref.current!.open) ref.current!.close();
  }, [open]);
  return (
    <dialog ref={ref} className="about" data-arrows aria-labelledby="about-title" onClose={close}
      onClick={(e) => { if (e.target === ref.current) close(); }}>
      {open && (
        <div className="about-in">
          <header><h2 id="about-title">About Space Sandbox</h2>
            <button className="icon" aria-label="Close" onClick={close}><Close /></button></header>
          <section>
            <h3>What is real, and what isn’t</h3>
            <dl className="honest">{DISCLOSURES.map((d) => <div key={d.title}><dt>{d.title}</dt><dd>{d.text}</dd></div>)}</dl>
          </section>
          <section className="keys-section">
            <h3>Keyboard</h3>
            <dl className="keys">{KEYS.map(([k, t]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t}</dd></div>)}</dl>
          </section>
          <section>
            <h3>Where the numbers come from</h3>
            <ul className="credits">{SOURCES.map((s) => <li key={s}>{s}</li>)}</ul>
          </section>
          <section>
            <h3>Images and catalogues</h3>
            <ul className="credits">
              {GROUPED.map((g) => (
                <li key={g[0].source + g[0].license}>
                  {g.map((c, i) => (
                    <Fragment key={c.asset + c.url}>
                      {i > 0 && ', '}<a href={c.url} target="_blank" rel="noreferrer">{title(c.asset)}</a>
                    </Fragment>
                  ))}
                  <span className="soft">{g[0].source}. {g[0].license}</span>
                </li>
              ))}
              <li><a href="https://github.com/CatharsisFonts/Ysabeau" target="_blank" rel="noreferrer">Ysabeau Office typeface</a>
                <span className="soft">Christian Thalmann, Catharsis Fonts. SIL Open Font License 1.1</span></li>
            </ul>
          </section>
        </div>
      )}
    </dialog>
  );
}
