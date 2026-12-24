import { useEffect, useRef, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useStore } from '@/state/store';
import { getBody } from '@/data/bodies';
import { EARTH, SUN, find } from './bodies';
import { AU_KM, C_KM_S, distance, feel, lightTime } from './format';
import { reducedMotion, useCompact } from './uiStore';

/*
 * The signature instrument: every distance from 1 km to beyond Pluto on one line.
 * Equal steps along the line are equal multiples (logarithmic), so the needle can cross
 * from a mountain's height to the orbit of Neptune without leaving the screen.
 */
const LO = 0; // 10^0 km
const HI = Math.log10(5e10);
const at = (km: number) => Math.min(1, Math.max(0, (Math.log10(Math.max(km, 1)) - LO) / (HI - LO)));

const moon = getBody('moon')!;
const neptune = getBody('neptune')!;
const lengths = { earthWidth: EARTH.radiusKm * 2, moonDistance: moon.semiMajorAxisKm! };

/** align: which way the text leans from its tick, so close neighbours don't collide. */
interface Mark { km: number; text: string; short?: string; align?: 'l' | 'r'; minor?: 1 | 2 }
const THINGS: Mark[] = [
  { km: 8.849, text: 'Everest', minor: 2 }, // 8,848.86 m, 2020 Nepal/China survey
  { km: 100, text: 'Edge of space', align: 'r', minor: 1 }, // Kármán line, FAI definition
  { km: 400, text: 'Space station', align: 'l', minor: 1 }, // typical ISS altitude, NASA
  { km: lengths.earthWidth, text: 'Earth’s width', short: 'Earth' },
  { km: lengths.moonDistance, text: 'Earth to Moon', short: 'Moon', align: 'r' },
  { km: SUN.radiusKm * 2, text: 'Sun’s width', align: 'l', minor: 1 },
  { km: AU_KM, text: 'Earth to Sun', short: 'Sun' },
  { km: neptune.semiMajorAxisKm!, text: 'Sun to Neptune', short: 'Neptune' },
];
const LIGHT: Mark[] = [
  { km: C_KM_S, text: '1 light-second' },
  { km: C_KM_S * 60, text: '1 light-minute', minor: 1 },
  { km: C_KM_S * 3600, text: '1 light-hour' },
];
const DECADES = Array.from({ length: Math.floor(HI) + 1 }, (_, i) => i);
const pos = (km: number) => ({ '--at': at(km) }) as CSSProperties;

export function ScaleLine() {
  const compact = useCompact();
  const line = useRef<HTMLDivElement>(null);
  const needle = useRef<HTMLDivElement>(null);
  const flag = useRef<HTMLDivElement>(null);
  const value = useRef<HTMLSpanElement>(null);
  const unit = useRef<HTMLSpanElement>(null);
  const from = useRef<HTMLSpanElement>(null);
  const light = useRef<HTMLSpanElement>(null);
  const like = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let width = line.current!.clientWidth;
    const still = reducedMotion();
    const move = still ? null : gsap.quickTo(needle.current, 'x', { duration: 0.35, ease: 'power2.out' });
    const carry = still ? null : gsap.quickTo(flag.current, 'x', { duration: 0.35, ease: 'power2.out' });
    let flipped = false;
    let chars = -1;
    let flagW = 0;

    const write = () => {
      const { cameraDistanceKm: km, selectedId } = useStore.getState();
      const x = at(km) * width;
      if (move) move(x); else gsap.set(needle.current, { x });
      const d = distance(km);
      value.current!.textContent = d.value;
      unit.current!.textContent = d.unit;
      const b = find(selectedId) ?? SUN;
      from.current!.textContent = `from ${b.id === 'sun' ? 'the Sun' : b.id === 'moon' ? 'the Moon' : b.name}`;
      light.current!.textContent = `Light takes ${lightTime(km)}`;
      like.current!.textContent = feel(km, lengths);
      // Digits are all one width, so the box only needs measuring when the character count changes.
      const n = flag.current!.textContent!.length;
      if (n !== chars) { chars = n; flagW = flag.current!.offsetWidth; }
      const flip = !compact && x + 12 + flagW > width;
      if (flip !== flipped) { flipped = flip; flag.current!.classList.toggle('flip', flip); }
      // Beside the needle; on small screens, centred above it and kept inside the line.
      const fx = compact ? Math.min(Math.max(0, x - flagW / 2), width - flagW) : flip ? x - 12 - flagW : x + 12;
      if (carry) carry(fx); else gsap.set(flag.current, { x: fx });
    };

    const ro = new ResizeObserver(() => { width = line.current!.clientWidth; write(); });
    ro.observe(line.current!);
    write();
    const off = useStore.subscribe((s, p) => {
      if (s.cameraDistanceKm !== p.cameraDistanceKm || s.selectedId !== p.selectedId) write();
    });
    return () => { off(); ro.disconnect(); gsap.killTweensOf([needle.current, flag.current]); };
  }, [compact]);

  return (
    <section className="scale" aria-label="Distance scale">
      <div className="scale-line" ref={line}>
        <div className="scale-draw" data-label-shield>
          <div className="scale-rule" />
          {DECADES.map((d) => <i key={d} className="tick" style={pos(10 ** d)} />)}
          {THINGS.map((m) => (
            <span key={m.text} className={`mark up ${m.align ?? ''} m${m.minor ?? 0}`} style={pos(m.km)}>{compact ? m.short ?? m.text : m.text}</span>
          ))}
          {LIGHT.map((m) => (
            <span key={m.text} className={`mark down m${m.minor ?? 0}`} style={pos(m.km)}>{m.text}</span>
          ))}
        </div>
        <div className="needle" ref={needle} />
        <div className="flag" data-label-shield ref={flag}>
          <p className="flag-main"><span ref={value} /> <span ref={unit} /> <span ref={from} className="soft" /></p>
          <p className="flag-sub"><span ref={light} /><span ref={like} className="flag-like" /></p>
        </div>
      </div>
      <p className="scale-key">Each small tick is ten times farther than the one before</p>
    </section>
  );
}
