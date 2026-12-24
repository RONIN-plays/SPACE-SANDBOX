import type { CSSProperties, ReactNode } from 'react';
import { useStore } from '@/state/store';
import { find } from './bodies';
import { AU_KM, celsius, gravity, gravityVsEarth, kindPhrase, ratio, sci, sig, solarDay, span } from './format';
import { EARTH } from './bodies';
import { EclipseNote } from './EclipseNote';
import { SizeCompare } from './SizeCompare';
import { useUi } from './uiStore';

function Row({ term, value, note }: { term: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="row">
      <dt>{term}</dt>
      <dd>{value}{note && <small>{note}</small>}</dd>
    </div>
  );
}

/** Data sources name the field; people read the row. */
export const readable = (s: string) => s.replace(/meanTempK/g, 'Temperature');

/** The rows above already cover these, computed the same way for every body. */
const COVERED = /^(surface gravity|gravity at|one solar day|solar day|lunar day|day length)/i;

const far = (km: number) =>
  km >= 1e9 ? `${sig(km / 1e9, 4)} billion km` : km >= 1e6 ? `${sig(km / 1e6, 4)} million km` : `${sig(Math.round(km), 6)} km`;

export function BodyPanel({ foldable = false }: { foldable?: boolean }) {
  const id = useStore((s) => s.selectedId);
  const folded = useUi((s) => s.bodyFolded) && foldable;
  const enlarge = useStore((s) => s.enlarge);
  const b = find(id);
  if (!b) {
    return (
      <div className="body body-none" data-label-shield>
        <h2>Solar system</h2>
        <p>Pick a place from the list, or click one.</p>
        {!enlarge && <p className="soft">From this far out, every planet is much smaller than a pixel. The dots only mark where they are.</p>}
      </div>
    );
  }
  const parent = find(b.parentId);
  const isEarth = b.id === 'earth';
  const mass = sci(b.massKg);
  const day = solarDay(b, parent);
  const rot = b.rotationHours / 24;
  const parentName = parent?.id === 'sun' ? 'the Sun' : parent?.name;
  const a = b.semiMajorAxisKm;
  const e = b.eccentricity;

  return (
    <article className="body" key={b.id} style={{ '--body': b.color } as CSSProperties} aria-labelledby="body-name">
      <header data-label-shield>
        <h2 id="body-name">{b.name}</h2>
        <p className="body-kind">
          {kindPhrase(b, parent)}
          {foldable && (
            <button className="link" aria-expanded={!folded} onClick={() => useUi.getState().set({ bodyFolded: !folded })}>
              {folded ? 'Show details' : 'Hide details'}
            </button>
          )}
        </p>
        {foldable && <EclipseNote />}
      </header>
      {!folded && (
        <div className="body-scroll" data-label-shield data-arrows tabIndex={0} role="group" aria-label={`Details about ${b.name}`}>
          <p className="summary">{b.summary}</p>
          <SizeCompare body={b} />
          <dl>
            <Row term="Diameter" value={`${sig(b.radiusKm * 2, b.radiusKm < 100 ? 3 : 5)} km`}
              note={isEarth ? undefined : `${ratio(b.radiusKm / EARTH.radiusKm)} Earth’s`} />
            <Row term="Mass" value={<>{mass.m} × 10<sup>{mass.e}</sup> kg</>}
              note={isEarth ? undefined : `${ratio(b.massKg / EARTH.massKg)} Earth’s`} />
            <Row term="Gravity" value={<>{sig(gravity(b), 3)} m/s²</>}
              note={isEarth ? undefined : `70 kg would feel like ${sig(70 * gravityVsEarth(b), 2)} kg`} />
            {day != null && <Row term="Day" value={span(day)} note="Sunrise to sunrise, on average" />}
            <Row term="Rotation" value={span(rot)} note={rot < 0 ? 'Spins backwards, relative to the stars' : 'Relative to the stars'} />
            {b.orbitalPeriodDays != null && (
              <Row term={b.kind === 'moon' ? 'Orbit' : 'Year'} value={span(b.orbitalPeriodDays)}
                note={`Once around ${parentName}`} />
            )}
            {a != null && (
              <Row term={`From ${parentName}`} value={far(a)}
                note={<>{a > AU_KM * 0.1 && `${sig(a / AU_KM, 3)} AU on average`}
                  {e != null && e >= 0.01 && <>{a > AU_KM * 0.1 ? ', ranging ' : 'Ranges '}{`${far(a * (1 - e))} to ${far(a * (1 + e))}`}</>}</>} />
            )}
            <Row term="Temperature" value={celsius(b.meanTempK)} note={`${sig(b.meanTempK, 4)} K, ${b.kind === 'moon' && b.id !== 'moon' ? 'estimated, not measured' : 'on average'}`} />
            {b.facts.filter((f) => !COVERED.test(f.label)).map((f) => <Row key={f.label} term={f.label} value={f.value.charAt(0).toUpperCase() + f.value.slice(1)} />)}
          </dl>
          {!b.textures.map && <p className="source">No usable global map exists for {b.name}, so the surface you see is invented.</p>}
          <p className="source">Source: {readable(b.source)}</p>
        </div>
      )}
    </article>
  );
}
