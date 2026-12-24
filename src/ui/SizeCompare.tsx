import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { BodyData } from '@/contracts/types';
import { EARTH, SUN } from './bodies';
import { ratio, sig } from './format';
import { reducedMotion } from './uiStore';

const W = 320, H = 182, MID = 78, PAD = 6, LIMB = 34, NAME_ROOM = 66;

/**
 * Discs drawn to one common scale. Zooming changes that single scale (px per km), so the
 * proportions are exact at every moment, including halfway through.
 */
export function SizeCompare({ body }: { body: BodyData }) {
  const svg = useRef<SVGSVGElement>(null);
  const scale = useRef(0);
  const [far, setFar] = useState(body.id === 'sun');
  const small = body.id === 'sun' || body.id === 'earth' ? [EARTH] : [body, EARTH];
  const all = [...small, SUN];

  // Largest scale at which the non-Sun discs fit, leaving room for the Sun's edge.
  const widest = Math.max(...small.map((b) => b.equatorialRadiusKm));
  const sum = small.reduce((n, b) => n + b.equatorialRadiusKm * 2, 0);
  const near = Math.min((MID * 2 - 28) / (widest * 2), (W - PAD - LIMB - 18 * small.length) / sum);
  const wide = (MID * 2 - 16) / (SUN.equatorialRadiusKm * 2);

  useEffect(() => {
    const el = svg.current!;
    const discs = [...el.querySelectorAll('ellipse.disc')];
    const rings = [...el.querySelectorAll('circle.finder')];
    const names = [...el.querySelectorAll('text')];
    const draw = (k: number) => {
      scale.current = k;
      let edge = PAD, prev = -Infinity;
      all.forEach((b, i) => {
        const r = b.equatorialRadiusKm * k;
        let x = edge + r;
        if (b !== SUN) x = Math.max(x, prev + NAME_ROOM, 30);
        // When the Sun can't fit, only its edge shows at the right.
        if (b === SUN) x += Math.min(Math.max(0, edge + 2 * r - W), Math.max(0, W - LIMB - edge));
        discs[i].setAttribute('rx', String(r));
        discs[i].setAttribute('ry', String(b.polarRadiusKm * k));
        rings[i].setAttribute('cx', String(x));
        rings[i].setAttribute('opacity', r < 1.5 ? '1' : '0');
        const cut = x + r > W;
        names[i].setAttribute('x', String(cut ? W - 2 : x));
        names[i].setAttribute('text-anchor', cut ? 'end' : 'middle');
        discs[i].setAttribute('cx', String(x));
        edge = x + Math.max(r, b === SUN ? 0 : 4) + 18;
        prev = x;
      });
    };
    const target = far ? wide : near;
    if (!scale.current || reducedMotion()) { draw(target); return; }
    const o = { l: Math.log(scale.current) };
    const t = gsap.to(o, { l: Math.log(target), duration: 1.4, ease: 'power2.inOut', onUpdate: () => draw(Math.exp(o.l)) });
    return () => { t.kill(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [far, body.id]);

  const vsSun = SUN.radiusKm / (body.id === 'sun' ? EARTH.radiusKm : body.radiusKm);
  const who = body.id === 'sun' ? 'Earth' : body.id === 'moon' ? 'the Moon' : body.name;
  const words = body.id === 'sun' || body.id === 'earth'
    ? `The Sun is ${sig(Number(vsSun.toPrecision(3)))} times as wide as Earth.`
    : `${body.id === 'moon' ? 'The Moon' : body.name} is ${ratio(body.radiusKm / EARTH.radiusKm)} Earth’s width. The Sun is ${sig(Number(vsSun.toPrecision(3)))} times as wide as ${who}.`;
  const tiny = !far && body.radiusKm * near < 1.5;

  return (
    <figure className="compare">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={words}>
        <clipPath id="disc-area"><rect width={W} height={MID * 2} /></clipPath>
        {all.map((b) => (
          <g key={b.id}>
            <ellipse className="disc" clipPath="url(#disc-area)" cy={MID} fill={b.color} />
            <circle className="finder" cy={MID} r="7" />
            <text y={H - 9}>{b.name}</text>
          </g>
        ))}
      </svg>
      <figcaption>
        {words}{tiny && ` The ring marks ${who}, a speck at this scale.`}
        <button className="link" onClick={() => setFar(!far)}>{far ? 'Zoom in to Earth' : 'Zoom out to the whole Sun'}</button>
      </figcaption>
    </figure>
  );
}
